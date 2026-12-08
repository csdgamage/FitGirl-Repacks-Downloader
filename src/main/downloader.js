// Download queue with pause / resume (HTTP Range), retry, and persistence across restarts.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');
const store = require('./store');
const schedule = require('./schedule');

const ACTIVE = new Set(['resolving', 'downloading']);
const MAX_ATTEMPTS = 5;

class LinkExpiredError extends Error {}
class Semaphore {
  constructor(n) {
    this.n = n;
    this.waiters = [];
  }
  async acquire() {
    if (this.n > 0) {
      this.n--;
      return;
    }
    await new Promise((r) => this.waiters.push(r));
  }
  release() {
    const next = this.waiters.shift();
    if (next) next();
    else this.n++;
  }
}

function sanitize(name) {
  const clean = String(name)
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/[. ]+$/, '')
    .trim();
  return clean.slice(0, 180) || 'download';
}

class DownloadManager extends EventEmitter {
  constructor({ ses, resolver, getSettings }) {
    super();
    this.ses = ses;
    this.resolver = resolver;
    this.getSettings = getSettings;
    this.resolveGate = new Semaphore(getSettings().resolveConcurrency);
    this.tasks = [];
    this.override = false; // "Download now": ignore the schedule until the next window opens
    this.windowOpen = schedule.isOpen(getSettings());
    this.load();
    this.ticker = setInterval(() => this.tick(), 1000);
  }

  // ---------- persistence ----------
  load() {
    const saved = store.read('tasks.json', []);
    this.tasks = saved.map((t) => ({
      ...t,
      status: ACTIVE.has(t.status) || t.status === 'queued' ? 'paused' : t.status,
      speed: 0,
    }));
    for (const t of this.tasks) {
      if (t.status !== 'done') t.received = partSize(t);
    }
  }

  save() {
    const plain = this.tasks.map(({ _ac, _stop, _last, retryAt, ...t }) => t);
    store.write('tasks.json', plain);
  }

  scheduleSave() {
    if (this._saveTimer) return;
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this.save();
    }, 1500);
  }

  // ---------- schedule ----------
  scheduleState() {
    const s = this.getSettings();
    return {
      enabled: !!s.scheduleEnabled,
      open: this.windowOpen,
      override: this.override,
      start: s.scheduleStart,
      end: s.scheduleEnd,
      days: s.scheduleDays,
      nextChange: schedule.nextChange(s),
    };
  }

  canRun() {
    return this.override || this.windowOpen;
  }

  setOverride(on) {
    this.override = !!on && this.getSettings().scheduleEnabled;
    this.emit('schedule', this.scheduleState());
    this.checkSchedule();
    this.changed();
    return this.scheduleState();
  }

  // Called every second and after the settings change.
  checkSchedule(force = false) {
    const s = this.getSettings();
    const open = schedule.isOpen(s);
    if (!s.scheduleEnabled) this.override = false;
    const changed = open !== this.windowOpen;
    if (changed || force) {
      this.windowOpen = open;
      if (changed && open) this.override = false; // the schedule takes over again
      this.emit('schedule', this.scheduleState());
    }
    if (this.canRun()) {
      this.pump();
      return;
    }
    // Outside the window: stop running parts. They go back to the queue and continue from
    // where they stopped (the .part file is kept) when the window opens again.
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
  snapshot() {
    return this.tasks.map(({ _ac, _stop, _last, ...t }) => t);
  }

  add({ title, files }) {
    const s = this.getSettings();
    const dir = s.subfolderPerGame && title ? path.join(s.downloadDir, sanitize(title)) : s.downloadDir;
    let added = 0;
    for (const f of files) {
      const savePath = path.join(dir, sanitize(f.name));
      const existing = this.tasks.find((t) => t.savePath === savePath);
      if (existing) {
        if (existing.status === 'error' || existing.status === 'paused') this.resume(existing.id);
        continue;
      }
      const task = {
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
    this.changed();
    this.pump();
    return { added, dir };
  }

  action(id, action) {
    if (action === 'pause') return this.pause(id);
    if (action === 'resume' || action === 'retry') return this.resume(id);
    if (action === 'cancel') return this.cancel(id, true);
    if (action === 'remove') return this.cancel(id, false);
  }

  bulk(action) {
    if (action === 'pauseAll') this.tasks.forEach((t) => this.pause(t.id));
    if (action === 'resumeAll') this.tasks.forEach((t) => this.resume(t.id));
    if (action === 'clearDone') {
      this.tasks = this.tasks.filter((t) => t.status !== 'done');
      this.changed();
    }
  }

  pause(id) {
    const t = this.find(id);
    if (!t || t.status === 'done' || t.status === 'error') return;
    if (ACTIVE.has(t.status)) this.stop(t, 'pause');
    t.status = 'paused';
    t.speed = 0;
    this.changed();
  }

  resume(id) {
    const t = this.find(id);
    if (!t || !(t.status === 'paused' || t.status === 'error')) return;
    t.status = 'queued';
    t.error = null;
    t.attempts = 0;
    t.retryAt = 0;
    this.changed();
    this.pump();
  }

  // deleteFiles=true: cancel and delete partial data. false: just drop from the list.
  cancel(id, deleteFiles) {
    const t = this.find(id);
    if (!t) return;
    if (ACTIVE.has(t.status)) this.stop(t, 'remove');
    this.tasks = this.tasks.filter((x) => x !== t);
    if (deleteFiles && t.status !== 'done') fs.rm(t.savePath + '.part', { force: true }, () => {});
    this.changed();
    this.pump();
  }

  async shutdown() {
    for (const t of this.tasks) if (ACTIVE.has(t.status)) this.stop(t, 'pause');
    clearInterval(this.ticker);
    this.save();
  }

  // ---------- internals ----------
  find(id) {
    return this.tasks.find((t) => t.id === id);
  }

  stop(t, reason) {
    t._stop = reason;
    if (t._ac) t._ac.abort();
  }

  changed() {
    this.emit('update');
    this.scheduleSave();
  }

  tick() {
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
    if (any) this.emit('update');
  }

  pump() {
    if (!this.canRun()) return;
    const limit = this.getSettings().concurrency;
    let active = this.tasks.filter((t) => ACTIVE.has(t.status)).length;
    const now = Date.now();
    for (const t of this.tasks) {
      if (active >= limit) break;
      // t._ac set = a previous run is still shutting down; it calls pump() when it is done.
      if (t.status !== 'queued' || t._ac || (t.retryAt && t.retryAt > now)) continue;
      active++;
      this.run(t);
    }
  }

  async run(t) {
    t._stop = null;
    t.error = null;
    t.retryAt = 0;
    try {
      if (!t.dlUrl) {
        t.status = 'resolving';
        this.changed();
        t._ac = new AbortController();
        await this.resolveGate.acquire();
        try {
          if (t._stop) throw new Error('stopped');
          t.dlUrl = await this.resolver.resolve(t.pageUrl, { signal: t._ac.signal });
        } finally {
          this.resolveGate.release();
        }
      }
      t.status = 'downloading';
      t._last = t.received;
      this.changed();
      await this.download(t);
      t.status = 'done';
      t.speed = 0;
      t.attempts = 0;
    } catch (err) {
      t.speed = 0;
      if (t._stop === 'pause') {
        if (t.status !== 'queued') t.status = 'paused'; // user may already have pressed Resume
      } else if (t._stop === 'schedule') {
        if (t.status !== 'paused') t.status = 'queued'; // waits for the next download window
      } else if (t._stop === 'remove') {
        // already removed from the list
      } else {
        if (err instanceof LinkExpiredError) t.dlUrl = null; // get a fresh link next time
        t.attempts = (t.attempts || 0) + 1;
        t.error = err.message || String(err);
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

  async download(t) {
    const tmp = t.savePath + '.part';
    fs.mkdirSync(path.dirname(t.savePath), { recursive: true });
    let offset = fileSize(tmp);

    t._ac = new AbortController();
    const res = await this.ses.fetch(t.dlUrl, {
      headers: offset ? { Range: `bytes=${offset}-` } : {},
      signal: t._ac.signal,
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

    if (res.status === 206) {
      const m = /\/(\d+)\s*$/.exec(res.headers.get('content-range') || '');
      t.total = m ? Number(m[1]) : offset + Number(res.headers.get('content-length') || 0);
    } else {
      offset = 0; // server ignored Range: start over
      t.total = Number(res.headers.get('content-length') || 0);
    }
    t.received = offset;
    this.changed();

    const counter = new Transform({
      transform: (chunk, _enc, cb) => {
        t.received += chunk.length;
        cb(null, chunk);
      },
    });
    await pipeline(
      Readable.fromWeb(res.body),
      counter,
      fs.createWriteStream(tmp, { flags: offset ? 'a' : 'w' }),
      { signal: t._ac.signal }
    );

    if (t.total && t.received !== t.total) {
      throw new Error(`Incomplete download (${t.received} of ${t.total} bytes)`);
    }
    if (!t.total) t.total = t.received;
    fs.renameSync(tmp, t.savePath);
  }
}

function fileSize(p) {
  try {
    return fs.statSync(p).size;
  } catch {
    return 0;
  }
}

function partSize(t) {
  return fileSize(t.savePath + '.part');
}

module.exports = { DownloadManager, sanitize };
