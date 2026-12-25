// Download queue with pause / resume (HTTP Range), retry, and persistence across restarts.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Session } from 'electron';
import * as store from './store';
import * as schedule from './schedule';
import type { Resolver } from './resolver';

const ACTIVE = new Set<TaskStatus>(['resolving', 'downloading']);
const MAX_ATTEMPTS = 5;

// How downloads are read and written, see saveBody().
const WRITE_SIZE = 1024 * 1024; // bytes per disk write
const GULP_SIZE = 1024 * 1024; // bytes to let collect during a pause
const MAX_PAUSE_MS = 100;
const BIG_READ = 32 * 1024; // a read this big means more was waiting

/** Why a running task was stopped: the user paused it, removed it, or the schedule's window closed. */
type StopReason = 'pause' | 'remove' | 'schedule';

/** A task plus the bits that only matter while the app runs (never saved or sent to the window). */
interface LiveTask extends Task {
  _ac?: AbortController | null; // aborts the running lookup or download
  _stop?: StopReason | null;
  _last?: number; // bytes received at the previous speed sample
}

interface ManagerEvents {
  update: [];
  schedule: [ScheduleState];
}

class LinkExpiredError extends Error {}

class Semaphore {
  private waiters: (() => void)[] = [];
  constructor(private n: number) {}
  async acquire(): Promise<void> {
    if (this.n > 0) {
      this.n--;
      return;
    }
    await new Promise<void>((r) => this.waiters.push(r));
  }
  release(): void {
    const next = this.waiters.shift();
    if (next) next();
    else this.n++;
  }
}

export function sanitize(name: string): string {
  const clean = String(name)
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/[. ]+$/, '')
    .trim();
  return clean.slice(0, 180) || 'download';
}

/** "2026-12-08" in local time: the daily limit counts from midnight to midnight. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The parts of one archive set ("Game.part01.rar" ... "Game.part76.rar" in one folder), or null. */
function setKey(t: Task): string | null {
  const m = /^(.*)\.part0*\d+\.rar$/i.exec(path.basename(t.savePath));
  return m ? `${path.dirname(t.savePath)}\n${m[1].toLowerCase()}` : null;
}

/**
 * Speed limit shared by every download: a token bucket that holds at most one second of data.
 * reserve() books bytes and says how long to wait before passing them on.
 */
class RateLimiter {
  private avail = 0;
  private last = Date.now();

  reserve(n: number, bytesPerSec: number): number {
    const now = Date.now();
    if (!bytesPerSec) {
      this.avail = 0;
      this.last = now;
      return 0;
    }
    this.avail = Math.min(bytesPerSec, this.avail + ((now - this.last) / 1000) * bytesPerSec);
    this.last = now;
    this.avail -= n;
    return this.avail >= 0 ? 0 : Math.ceil((-this.avail / bytesPerSec) * 1000);
  }
}

/** Drops the runtime-only fields. */
function plain({ _ac, _stop, _last, ...t }: LiveTask): Task {
  return t;
}

export class DownloadManager extends EventEmitter<ManagerEvents> {
  tasks: LiveTask[] = [];
  private override = false; // "Download now": ignore the schedule until the next window opens
  private windowOpen: boolean;
  private readonly ses: Session;
  private readonly resolver: Resolver;
  private readonly getSettings: () => Settings;
  private readonly resolveGate: Semaphore;
  private readonly ticker: NodeJS.Timeout;
  private saveTimer: NodeJS.Timeout | null = null;
  private readonly limiter = new RateLimiter();
  private usage = store.read<{ day: string; bytes: number }>('usage.json', { day: today(), bytes: 0 });
  private usageSavedAt = 0;
  private limitOverrideDay: string | null = null; // "Download anyway" was pressed on this day
  private limitHeld = false;

  constructor({ ses, resolver, getSettings }: { ses: Session; resolver: Resolver; getSettings: () => Settings }) {
    super();
    this.ses = ses;
    this.resolver = resolver;
    this.getSettings = getSettings;
    this.resolveGate = new Semaphore(getSettings().resolveConcurrency);
    this.windowOpen = schedule.isOpen(getSettings());
    this.load();
    this.ticker = setInterval(() => this.tick(), 1000);
  }

  // ---------- persistence ----------
  private load(): void {
    const saved = store.read<Task[]>('tasks.json', []);
    this.tasks = saved.map((t) => ({
      ...t,
      status: ACTIVE.has(t.status) || t.status === 'queued' ? 'paused' : t.status,
      speed: 0,
    }));
    for (const t of this.tasks) {
      if (t.status !== 'done') t.received = partSize(t);
    }
  }

  private save(): void {
    store.write(
      'tasks.json',
      this.tasks.map((t) => {
        const { retryAt, ...rest } = plain(t);
        return rest;
      })
    );
  }

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.save();
    }, 1500);
  }

  // ---------- daily limit ----------
  /** Bytes downloaded today (a new day starts from zero). */
  usedToday(): number {
    if (this.usage.day !== today()) this.usage = { day: today(), bytes: 0 };
    return this.usage.bytes;
  }

  private countUsage(n: number): void {
    this.usedToday();
    this.usage.bytes += n;
  }

  private saveUsage(force = false): void {
    if (!force && Date.now() - this.usageSavedAt < 10000) return;
    this.usageSavedAt = Date.now();
    store.write('usage.json', this.usage);
  }

  private dailyLimitBytes(): number {
    return Math.round((this.getSettings().dailyLimit || 0) * 1024 ** 3);
  }

  /** The daily limit is used up and "Download anyway" wasn't pressed today. */
  limitReached(): boolean {
    const limit = this.dailyLimitBytes();
    return limit > 0 && this.usedToday() >= limit && this.limitOverrideDay !== today();
  }

  setLimitOverride(on: boolean): ScheduleState {
    this.limitOverrideDay = on ? today() : null;
    this.checkSchedule(true);
    this.changed();
    return this.scheduleState();
  }

  // ---------- schedule ----------
  scheduleState(): ScheduleState {
    const s = this.getSettings();
    return {
      enabled: !!s.scheduleEnabled,
      open: this.windowOpen,
      override: this.override,
      start: s.scheduleStart,
      end: s.scheduleEnd,
      days: s.scheduleDays,
      nextChange: schedule.nextChange(s),
      dailyLimit: this.dailyLimitBytes(),
      usedToday: this.usedToday(),
      limitReached: this.limitReached(),
      limitOverride: this.limitOverrideDay === today(),
    };
  }

  canRun(): boolean {
    return (this.override || this.windowOpen) && !this.limitReached();
  }

  setOverride(on: boolean): ScheduleState {
    this.override = !!on && this.getSettings().scheduleEnabled;
    this.emit('schedule', this.scheduleState());
    this.checkSchedule();
    this.changed();
    return this.scheduleState();
  }

  /** Called every second and after the settings change. */
  checkSchedule(force = false): void {
    const s = this.getSettings();
    const open = schedule.isOpen(s);
    if (!s.scheduleEnabled) this.override = false;
    const changed = open !== this.windowOpen;
    const limited = this.limitReached();
    if (changed || force || limited !== this.limitHeld) {
      this.windowOpen = open;
      this.limitHeld = limited;
      if (changed && open) this.override = false; // the schedule takes over again
      this.emit('schedule', this.scheduleState());
    }
    if (this.canRun()) {
      this.pump();
      return;
    }
    // Outside the window, or the daily limit is used up: stop running parts. They go back to the
    // queue and continue from where they stopped (the .part file is kept) when they may run again.
    let held = false;
    for (const t of this.tasks) {
      if (ACTIVE.has(t.status) && !t._stop) {
        this.stop(t, 'schedule');
        held = true;
      }
    }
    if (held) this.changed();
  }

  // ---------- public API ----------
  snapshot(): Task[] {
    return this.tasks.map(plain);
  }

  add({ title, files }: AddDownloadsRequest): AddDownloadsResult {
    const dir = this.targetDir(title);
    let added = 0;
    for (const f of files) {
      const savePath = path.join(dir, sanitize(f.name));
      const existing = this.tasks.find((t) => t.savePath === savePath);
      if (existing) {
        if (f.size && !existing.expected) existing.expected = f.size;
        if (existing.status === 'error' || existing.status === 'paused') this.resume(existing.id);
        continue;
      }
      const task: LiveTask = {
        id: crypto.randomUUID(),
        name: f.name,
        group: f.group,
        title: title || '',
        pageUrl: f.pageUrl,
        dlUrl: null,
        savePath,
        status: 'queued',
        received: 0,
        total: 0,
        expected: f.size || 0,
        speed: 0,
        attempts: 0,
        error: null,
        addedAt: Date.now(),
      };
      if (fileSize(savePath) > 0 && !fs.existsSync(savePath + '.part')) {
        task.status = 'done';
        task.received = task.total = fileSize(savePath);
      } else {
        task.received = partSize(task);
      }
      this.tasks.push(task);
      added++;
    }
    this.shareExactSizes();
    this.changed();
    this.pump();
    return { added, dir };
  }

  /** The folder a game's files are saved in. */
  targetDir(title: string): string {
    const s = this.getSettings();
    return s.subfolderPerGame && title ? path.join(s.downloadDir, sanitize(title)) : s.downloadDir;
  }

  /** How much of each file is already saved in the game's folder (finished file or .part). */
  onDisk(title: string, names: string[]): Record<string, number> {
    const dir = this.targetDir(title);
    const out: Record<string, number> = {};
    for (const name of names) {
      const p = path.join(dir, sanitize(name));
      const bytes = fs.existsSync(p + '.part') ? fileSize(p + '.part') : fileSize(p);
      if (bytes) out[name] = bytes;
    }
    return out;
  }

  /**
   * The parts of a set are cut to one size, but the hoster rounds it ("2.0GB"). Once one part has
   * started, the server has told its exact size: the parts of its set that show the same rounded
   * size are that big too. (The last, smaller part shows another size and keeps its own.)
   */
  private shareExactSizes(): void {
    const exact = new Map<string, number>(); // set + rounded size -> exact size
    for (const t of this.tasks) {
      const key = setKey(t);
      if (key && t.total && t.expected) exact.set(`${key}\n${t.expected}`, t.total);
    }
    if (!exact.size) return;
    for (const t of this.tasks) {
      const key = setKey(t);
      const bytes = key && !t.total && t.expected ? exact.get(`${key}\n${t.expected}`) : undefined;
      if (bytes) t.expected = bytes;
    }
  }

  /** Sizes read from the hoster pages after the files were queued (pageUrl -> bytes). */
  setExpected(sizes: Record<string, number>): void {
    let any = false;
    for (const t of this.tasks) {
      const bytes = sizes[t.pageUrl];
      if (bytes > 0 && !t.expected) {
        t.expected = bytes;
        any = true;
      }
    }
    if (!any) return;
    this.shareExactSizes();
    this.changed();
  }

  action(id: string, action: TaskAction): void {
    if (action === 'pause') return this.pause(id);
    if (action === 'resume' || action === 'retry') return this.resume(id);
    if (action === 'cancel') return this.cancel(id, true);
    if (action === 'remove') return this.cancel(id, false);
  }

  bulk(action: BulkAction): void {
    if (action === 'pauseAll') this.tasks.forEach((t) => this.pause(t.id));
    if (action === 'resumeAll') this.tasks.forEach((t) => this.resume(t.id));
    if (action === 'clearDone') {
      this.tasks = this.tasks.filter((t) => t.status !== 'done');
      this.changed();
    }
    // Everything off the list. Finished files always stay; deleteAll also deletes unfinished .part files.
    if (action === 'removeAll' || action === 'deleteAll') {
      for (const t of [...this.tasks]) this.cancel(t.id, action === 'deleteAll');
    }
  }

  /** The same action for every part of one game (tasks share the game's title). */
  gameAction(game: string, action: GameAction): void {
    const parts = this.tasks.filter((t) => t.title === game);
    if (action === 'pause') parts.forEach((t) => this.pause(t.id));
    if (action === 'resume') parts.forEach((t) => this.resume(t.id));
    if (action === 'remove' || action === 'delete') parts.forEach((t) => this.cancel(t.id, action === 'delete'));
    if (action === 'up' || action === 'down' || action === 'top') this.moveGame(game, action);
  }

  /** Moves a game in the queue: its waiting parts get the free download slots before later games. */
  private moveGame(game: string, to: 'up' | 'down' | 'top'): void {
    const games = [...new Set(this.tasks.map((t) => t.title))];
    const i = games.indexOf(game);
    const j = to === 'top' ? 0 : to === 'up' ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= games.length) return;
    if (i !== j) {
      games.splice(i, 1);
      games.splice(j, 0, game);
      this.tasks = games.flatMap((g) => this.tasks.filter((t) => t.title === g));
    }
    // "Download first": hand the running slots of other games to this one. Their parts go back to
    // the queue and continue from where they stopped.
    if (to === 'top' && this.canRun()) {
      let waiting = this.tasks.filter((t) => t.title === game && t.status === 'queued').length;
      for (const t of this.tasks) {
        if (!waiting) break;
        if (t.title !== game && ACTIVE.has(t.status) && !t._stop) {
          this.stop(t, 'schedule');
          waiting--;
        }
      }
    }
    this.changed();
    this.pump();
  }

  pause(id: string): void {
    const t = this.find(id);
    if (!t || t.status === 'done' || t.status === 'error') return;
    if (ACTIVE.has(t.status)) this.stop(t, 'pause');
    t.status = 'paused';
    t.speed = 0;
    this.changed();
  }

  resume(id: string): void {
    const t = this.find(id);
    if (!t || !(t.status === 'paused' || t.status === 'error')) return;
    t.status = 'queued';
    t.error = null;
    t.attempts = 0;
    t.retryAt = 0;
    this.changed();
    this.pump();
  }

  /** deleteFiles=true: cancel and delete partial data. false: just drop from the list. */
  cancel(id: string, deleteFiles: boolean): void {
    const t = this.find(id);
    if (!t) return;
    if (ACTIVE.has(t.status)) this.stop(t, 'remove');
    this.tasks = this.tasks.filter((x) => x !== t);
    if (deleteFiles && t.status !== 'done') fs.rm(t.savePath + '.part', { force: true }, () => {});
    this.changed();
    this.pump();
  }

  async shutdown(): Promise<void> {
    for (const t of this.tasks) if (ACTIVE.has(t.status)) this.stop(t, 'pause');
    clearInterval(this.ticker);
    this.save();
    this.saveUsage(true);
  }

  // ---------- internals ----------
  private find(id: string): LiveTask | undefined {
    return this.tasks.find((t) => t.id === id);
  }

  private stop(t: LiveTask, reason: StopReason): void {
    t._stop = reason;
    if (t._ac) t._ac.abort();
  }

  private changed(): void {
    this.emit('update');
    this.scheduleSave();
  }

  private tick(): void {
    let any = false;
    for (const t of this.tasks) {
      if (t.status === 'downloading') {
        const last = t._last ?? t.received;
        const inst = Math.max(0, t.received - last);
        t.speed = t.speed ? t.speed * 0.6 + inst * 0.4 : inst;
        t._last = t.received;
        any = true;
      }
    }
    this.checkSchedule();
    if (this.tasks.some((t) => t.status === 'queued' && t.retryAt)) this.pump();
    if (any) {
      this.saveUsage();
      this.emit('update');
    }
  }

  pump(): void {
    if (!this.canRun()) return;
    const limit = this.getSettings().concurrency;
    let active = this.tasks.filter((t) => ACTIVE.has(t.status)).length;
    const now = Date.now();
    for (const t of this.tasks) {
      if (active >= limit) break;
      // t._ac set = a previous run is still shutting down; it calls pump() when it is done.
      if (t.status !== 'queued' || t._ac || (t.retryAt && t.retryAt > now)) continue;
      active++;
      void this.run(t);
    }
  }

  private async run(t: LiveTask): Promise<void> {
    t._stop = null;
    t.error = null;
    t.retryAt = 0;
    try {
      if (!t.dlUrl) {
        t.status = 'resolving';
        this.changed();
        const ac = (t._ac = new AbortController());
        await this.resolveGate.acquire();
        try {
          if (t._stop) throw new Error('stopped');
          t.dlUrl = await this.resolver.resolve(t.pageUrl, { signal: ac.signal });
        } finally {
          this.resolveGate.release();
        }
      }
      t.status = 'downloading';
      t._last = t.received;
      this.changed();
      await this.download(t, t.dlUrl);
      t.status = 'done';
      t.speed = 0;
      t.attempts = 0;
    } catch (err) {
      t.speed = 0;
      // Read through a function: TypeScript can't see that stop() changes t._stop during the awaits.
      const stop = stopReason(t);
      if (stop === 'pause') {
        if (t.status !== 'queued') t.status = 'paused'; // user may already have pressed Resume
      } else if (stop === 'schedule') {
        if (t.status !== 'paused') t.status = 'queued'; // waits for the next download window
      } else if (stop === 'remove') {
        // already removed from the list
      } else {
        if (err instanceof LinkExpiredError) t.dlUrl = null; // get a fresh link next time
        t.attempts = (t.attempts || 0) + 1;
        t.error = err instanceof Error ? err.message : String(err);
        if (t.attempts < MAX_ATTEMPTS && !/not found/i.test(t.error)) {
          t.status = 'queued';
          t.retryAt = Date.now() + 5000 * t.attempts;
        } else {
          t.status = 'error';
        }
      }
    } finally {
      t._ac = null;
      this.changed();
      this.pump();
    }
  }

  private async download(t: LiveTask, url: string): Promise<void> {
    const tmp = t.savePath + '.part';
    fs.mkdirSync(path.dirname(t.savePath), { recursive: true });
    let offset = fileSize(tmp);

    const ac = (t._ac = new AbortController());
    const res = await this.ses.fetch(url, {
      headers: offset ? { Range: `bytes=${offset}-` } : {},
      signal: ac.signal,
      cache: 'no-store',
    });

    if (res.status === 416 && t.total && offset >= t.total) {
      fs.renameSync(tmp, t.savePath);
      return;
    }
    if ([401, 403, 404, 410, 416].includes(res.status)) {
      throw new LinkExpiredError(`Link expired (HTTP ${res.status}), getting a new one`);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (/text\/html/i.test(res.headers.get('content-type') || '')) {
      res.body?.cancel().catch(() => {});
      throw new LinkExpiredError('Hoster returned a web page instead of the file, getting a new link');
    }
    if (!res.body) throw new Error('The hoster sent an empty reply');

    if (res.status === 206) {
      const m = /\/(\d+)\s*$/.exec(res.headers.get('content-range') || '');
      t.total = m ? Number(m[1]) : offset + Number(res.headers.get('content-length') || 0);
    } else {
      offset = 0; // server ignored Range: start over
      t.total = Number(res.headers.get('content-length') || 0);
    }
    t.received = offset;
    this.shareExactSizes();
    this.changed();

    await this.saveBody(t, res.body, tmp, offset > 0, ac.signal);

    if (t.total && t.received !== t.total) {
      throw new Error(`Incomplete download (${t.received} of ${t.total} bytes)`);
    }
    if (!t.total) t.total = t.received;
    fs.renameSync(tmp, t.savePath);
  }

  /**
   * Writes the reply to the .part file.
   *
   * The network hands data over in pieces of 1-2 KB. Waking up for each one costs over half a CPU
   * core at 10 MB/s, so after catching up this pauses for a moment, lets Chromium's buffer
   * (about 2 MB) collect the data, and then takes it in a few big reads. The pause gets shorter
   * as the speed goes up, so the buffer never fills and fast connections stay fast.
   */
  private async saveBody(t: LiveTask, body: ReadableStream<Uint8Array>, file: string, append: boolean, signal: AbortSignal): Promise<void> {
    const reader = body.getReader();
    const out = await fs.promises.open(file, append ? 'a' : 'w').catch((err) => {
      reader.cancel().catch(() => {});
      throw err;
    });
    const buf = Buffer.allocUnsafe(WRITE_SIZE);
    let filled = 0; // bytes in buf
    let uncounted = 0; // bytes not yet passed to the daily total and the speed limit
    let got = 0; // bytes since the last pause
    let sawBig = false; // a big piece since the last pause: Chromium's buffer had data waiting
    let speed = 0; // bytes per ms
    let since = performance.now();

    const flush = async () => {
      const n = filled;
      filled = 0;
      if (n) await out.writeFile(buf.subarray(0, n));
    };

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        for (let i = 0; i < value.length; ) {
          const n = Math.min(value.length - i, WRITE_SIZE - filled);
          buf.set(value.subarray(i, i + n), filled);
          filled += n;
          i += n;
          if (filled === WRITE_SIZE) await flush();
        }
        t.received += value.length;
        uncounted += value.length;
        got += value.length;

        // Caught up: a small piece after a big one, or as much as a full pause brings in.
        const big = value.length >= BIG_READ;
        const caughtUp = !big && (sawBig || got >= Math.min(GULP_SIZE, speed * MAX_PAUSE_MS));
        sawBig ||= big;
        if (!caughtUp && uncounted < BIG_READ) continue;

        this.countUsage(uncounted);
        // Reading later slows the connection itself down.
        const hold = this.limiter.reserve(uncounted, (this.getSettings().speedLimit || 0) * 1024 * 1024);
        uncounted = 0;
        let pause = 0;
        if (caughtUp) {
          const now = performance.now();
          const inst = got / Math.max(now - since, 0.01);
          speed = speed ? speed * 0.7 + inst * 0.3 : inst;
          since = now;
          got = 0;
          sawBig = false;
          pause = Math.min(MAX_PAUSE_MS, GULP_SIZE / speed);
        }
        // Short holds can wait for the next pause: the limiter remembers what is owed.
        const wait = caughtUp || hold >= MAX_PAUSE_MS ? Math.max(pause, hold) : 0;
        if (wait >= 2) await sleep(wait, undefined, { signal });
      }
      signal.throwIfAborted();
      await flush();
    } catch (err) {
      reader.cancel().catch(() => {});
      await flush().catch(() => {}); // keep what arrived: the next try continues from there
      throw err;
    } finally {
      if (uncounted) this.countUsage(uncounted);
      await out.close();
    }
  }
}

function stopReason(t: LiveTask): StopReason | null {
  return t._stop ?? null;
}

function fileSize(p: string): number {
  try {
    return fs.statSync(p).size;
  } catch {
    return 0;
  }
}

function partSize(t: Task): number {
  return fileSize(t.savePath + '.part');
}
