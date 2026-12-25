// Downloads one file over several connections.
//
// The hoster gives each connection a limited speed, so one connection leaves most of a fast line
// unused. The file is handed out in blocks, front to back; when no block is left, the biggest one
// still running is split so every connection stays busy until the end.

import { setTimeout as sleep } from 'node:timers/promises';
import type { Session } from 'electron';
import { arrived, PartFile, type Gap } from './partfile';

const BLOCK = 64 * 1024 * 1024; // bytes handed to a connection at a time
const MIN_SPLIT = 8 * 1024 * 1024; // don't split what is nearly done
const MAX_CONNECTIONS = 16; // all files together; every file always gets one
const STALL_MS = 30000; // a connection that brings nothing for this long is replaced
const SAVE_MS = 10000; // how often the map of missing ranges is saved

// How data is read and written, see receive().
const WRITE_SIZE = 1024 * 1024; // bytes per disk write
const GULP_SIZE = 1024 * 1024; // bytes to let collect during a pause
const MAX_PAUSE_MS = 100;
const BIG_READ = 32 * 1024; // a read this big means more was waiting

/** The direct link no longer works: get a new one from the hoster page. */
export class LinkExpiredError extends Error {}
/** Writing failed (disk full, drive gone): more connections won't help. */
class DiskError extends Error {}

export interface TransferOptions {
  ses: Session;
  url: string;
  savePath: string;
  knownTotal: number; // from an earlier run; 0 = not known
  abort: AbortController; // stops the transfer; what arrived stays on disk
  connections: () => number; // wanted for this file, read again while it runs
  onTotal: (total: number, received: number) => void;
  onBytes: (n: number) => void; // n more bytes arrived
  reserve: (n: number) => number; // books n bytes with the speed limit: ms to wait
}

interface Worker {
  gap: Gap; // the range it fills; gap.from moves up when data is on disk
  at: number; // next byte to read
  abort: AbortController;
  alive: number; // when data last arrived
}

let open = 0; // connections of all files

export async function transfer(o: TransferOptions): Promise<void> {
  const file = await PartFile.open(o.savePath);
  let complete = false;
  try {
    await new Transfer(o, file).run();
    complete = true;
  } finally {
    if (!complete) await file.save().catch(() => {});
    await file.close();
  }
  file.finish();
}

class Transfer {
  private readonly workers = new Set<Worker>();
  private allowed = Infinity; // lowered when the hoster refuses a connection
  private ranges = true; // the hoster can send a part of the file
  private lastError: unknown = null;
  private fatal: unknown = null;
  private wake: () => void = () => {};

  constructor(
    private readonly o: TransferOptions,
    private readonly file: PartFile
  ) {}

  async run(): Promise<void> {
    const { map } = this.file;
    if (map.total && !map.gaps.length) return; // complete, only the rename was missing
    if (!map.total && this.o.knownTotal && map.gaps[0].from === this.o.knownTotal) return; // the same, from an older version

    // The first connection tells the size, and whether the hoster can send ranges.
    const first = this.worker(map.gaps[0]);
    const body = await this.start(first);
    if (!body) return;
    this.o.onTotal(map.total, arrived(map));
    await this.file.save();
    if (this.ranges && this.o.connections() > 1) this.cut(first.gap, first.at + BLOCK);
    this.launch(first, body);
    this.fill();

    let saved = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      for (const w of this.workers) if (now - w.alive > STALL_MS) w.abort.abort(new Error('The connection stalled'));
      this.fill();
      if (now - saved > SAVE_MS) {
        saved = now;
        this.file.save().catch((err) => this.fail(err));
      }
    }, 2000);
    try {
      while (this.workers.size) await new Promise<void>((r) => (this.wake = r));
    } finally {
      clearInterval(timer);
    }
    if (this.fatal) throw this.fatal;
    this.o.abort.signal.throwIfAborted();
    if (map.gaps.length) throw this.lastError ?? new Error('Incomplete download');
  }

  private worker(gap: Gap): Worker {
    return { gap, at: gap.from, abort: new AbortController(), alive: Date.now() };
  }

  /** Something no other connection can make up for. */
  private fail(err: unknown): void {
    this.fatal ??= err;
    this.o.abort.abort();
  }

  /** Opens connections until this file has as many as it may use. */
  private fill(): void {
    if (!this.ranges || this.o.abort.signal.aborted) return;
    const want = Math.min(this.o.connections(), this.allowed);
    while (this.workers.size && this.workers.size < want && open < MAX_CONNECTIONS) {
      const gap = this.nextGap();
      if (!gap) return;
      this.launch(this.worker(gap));
    }
  }

  /** A range nobody works on (at most one block), or half of the biggest one that is running. */
  private nextGap(): Gap | null {
    const { gaps } = this.file.map;
    const taken = new Set([...this.workers].map((w) => w.gap));
    const free = gaps.find((g) => !taken.has(g));
    if (free) {
      this.cut(free, free.from + BLOCK);
      return free;
    }
    let big: Worker | null = null;
    const left = (w: Worker) => (w.gap.to ?? 0) - w.at;
    for (const w of this.workers) if (!big || left(w) > left(big)) big = w;
    if (!big || left(big) < MIN_SPLIT * 2) return null;
    return this.cut(big.gap, big.at + Math.ceil(left(big) / 2));
  }

  /** Ends a gap at `at`; the rest becomes a gap of its own. */
  private cut(gap: Gap, at: number): Gap | null {
    if (gap.to === null || at >= gap.to) return null;
    const rest: Gap = { from: at, to: gap.to };
    gap.to = at;
    const { gaps } = this.file.map;
    gaps.splice(gaps.indexOf(gap) + 1, 0, rest);
    return rest;
  }

  private launch(w: Worker, body?: ReadableStream<Uint8Array>): void {
    this.workers.add(w);
    open++;
    void this.work(w, body)
      .catch((err) => {
        this.lastError = err;
        if (err instanceof DiskError) this.fail(err);
      })
      .finally(() => {
        open--;
        this.workers.delete(w);
        // A failed range stays in the list: the timer gives it to a new connection in a moment.
        if (w.gap.to !== null && w.gap.from >= w.gap.to) {
          const { gaps } = this.file.map;
          gaps.splice(gaps.indexOf(w.gap), 1);
          // The last one to finish picks up what is left, also when the others failed.
          const free = this.workers.size ? null : gaps[0];
          if (free && !this.o.abort.signal.aborted) {
            this.cut(free, free.from + BLOCK);
            this.launch(this.worker(free));
          }
          this.fill();
        }
        this.wake();
      });
  }

  private async work(w: Worker, body?: ReadableStream<Uint8Array>): Promise<void> {
    if (!body) {
      const res = await this.request(w, w.gap.to).catch((err) => {
        this.refused();
        throw err;
      });
      const { map } = this.file;
      const range = parseRange(res);
      const etag = tagOf(res);
      if (res.status !== 206 || !res.body || !range || range.from !== w.at || range.total !== map.total || (map.etag && etag && etag !== map.etag)) {
        w.abort.abort();
        this.refused();
        throw problem(res) ?? new Error('The hoster sent the wrong part of the file');
      }
      body = res.body;
    }
    await this.receive(w, body);
  }

  /** The hoster (or the network) didn't accept one more connection: stay with the ones that run. */
  private refused(): void {
    this.allowed = Math.max(1, this.workers.size - 1);
  }

  private request(w: Worker, to: number | null): Promise<Response> {
    return this.o.ses.fetch(this.o.url, {
      headers: { Range: `bytes=${w.at}-${to === null ? '' : to - 1}` },
      signal: AbortSignal.any([this.o.abort.signal, w.abort.signal]),
      cache: 'no-store',
    });
  }

  /** The first request. Fills in the map; null = everything had arrived already. */
  private async start(w: Worker): Promise<ReadableStream<Uint8Array> | null> {
    const { map } = this.file;
    const res = await this.request(w, null);
    const etag = tagOf(res);
    const range = parseRange(res);

    if (res.status === 416 && w.at && range?.total === w.at && !map.total) {
      map.total = w.at;
      map.gaps = [];
      this.o.onTotal(map.total, map.total);
      return null;
    }
    if (res.status === 416 && range?.total && w.at > range.total) await this.file.reset(); // not this file's data
    const bad = problem(res);
    if (bad || !res.body) {
      w.abort.abort();
      throw bad ?? new Error('The hoster sent an empty reply');
    }
    const length = Number(res.headers.get('content-length') || 0);
    if (res.status === 206) {
      const total = range?.total || (length ? w.at + length : 0);
      const changed = (map.total && total !== map.total) || (map.etag && etag && etag !== map.etag);
      if (changed || (range && range.from !== w.at)) {
        w.abort.abort();
        await this.file.reset();
        throw new Error('The file changed on the hoster, starting over');
      }
      map.total = total;
      if (!total) this.ranges = false;
    } else {
      // The hoster ignores ranges: one connection, from the start.
      this.ranges = false;
      if (w.at) await this.file.reset();
      map.total = length;
      map.gaps = [w.gap];
      w.gap.from = w.at = 0;
      w.gap.to = null;
    }
    map.etag = etag;
    if (map.total && w.gap.to === null) w.gap.to = map.total;
    w.alive = Date.now();
    return res.body;
  }

  /**
   * Writes a reply to the file.
   *
   * The network hands data over in pieces of 1-2 KB. Waking up for each one costs over half a CPU
   * core at 10 MB/s, so after catching up this pauses for a moment, lets Chromium's buffer
   * (about 2 MB) collect the data, and then takes it in a few big reads. The pause gets shorter
   * as the speed goes up, so the buffer never fills and fast connections stay fast.
   */
  private async receive(w: Worker, body: ReadableStream<Uint8Array>): Promise<void> {
    const signal = AbortSignal.any([this.o.abort.signal, w.abort.signal]);
    const reader = body.getReader();
    const buf = Buffer.allocUnsafe(WRITE_SIZE);
    let filled = 0; // bytes in buf
    let uncounted = 0; // bytes not yet reported and booked with the speed limit
    let got = 0; // bytes since the last pause
    let sawBig = false; // a big piece since the last pause: Chromium's buffer had data waiting
    let speed = 0; // bytes per ms
    let since = performance.now();

    const flush = async () => {
      if (!filled) return;
      const n = filled;
      filled = 0;
      try {
        await this.file.write(buf.subarray(0, n), w.gap.from);
      } catch (err) {
        throw new DiskError(`Could not write the file: ${err instanceof Error ? err.message : err}`);
      }
      w.gap.from += n;
    };

    try {
      for (;;) {
        // gap.to can come closer while this runs: another connection took over the rest.
        const left = w.gap.to === null ? Infinity : w.gap.to - w.at;
        if (left <= 0) break;
        const { done, value: piece } = await reader.read();
        if (done) break;
        const room = w.gap.to === null ? Infinity : w.gap.to - w.at;
        const value = piece.length > room ? piece.subarray(0, room) : piece;
        w.at += value.length; // before any await, so a split never cuts into it
        w.alive = Date.now();
        uncounted += value.length;
        got += value.length;
        for (let i = 0; i < value.length; ) {
          const n = Math.min(value.length - i, WRITE_SIZE - filled);
          buf.set(value.subarray(i, i + n), filled);
          filled += n;
          i += n;
          if (filled === WRITE_SIZE) await flush();
        }

        // Caught up: a small piece after a big one, or as much as a full pause brings in.
        const big = value.length >= BIG_READ;
        const caughtUp = !big && (sawBig || got >= Math.min(GULP_SIZE, speed * MAX_PAUSE_MS));
        sawBig ||= big;
        if (!caughtUp && uncounted < BIG_READ) continue;

        this.o.onBytes(uncounted);
        const hold = this.o.reserve(uncounted); // reading later slows the connection itself down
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
        if (wait >= 2) {
          w.alive = Date.now() + wait; // waiting on purpose is not a stall
          await sleep(wait, undefined, { signal });
        }
      }
      signal.throwIfAborted();
      if (w.gap.to !== null && w.at < w.gap.to) throw new Error('The connection closed early');
      await flush();
      if (w.gap.to === null) {
        // The size was never told: the end of the reply is the end of the file.
        w.gap.to = this.file.map.total = w.at;
      }
    } catch (err) {
      if (!(err instanceof DiskError)) await flush(); // keep what arrived
      throw err;
    } finally {
      if (uncounted) this.o.onBytes(uncounted);
      reader.cancel().catch(() => {});
      w.abort.abort(); // cancel() alone leaves the request open, still taking up data
    }
  }
}

function tagOf(res: Response): string {
  return (res.headers.get('etag') || '').replace(/^W\//, '');
}

/** "bytes 0-99/200" or "bytes *\/200" (the reply when nothing is left to send). */
function parseRange(res: Response): { from: number; total: number } | null {
  const m = /^bytes\s+(?:(\d+)-\d+|\*)\/(\d+|\*)\s*$/i.exec(res.headers.get('content-range') || '');
  return m ? { from: Number(m[1] || 0), total: m[2] === '*' ? 0 : Number(m[2]) } : null;
}

/** Why a reply is not the file, or null when it is. */
function problem(res: Response): Error | null {
  if ([401, 403, 404, 410, 416].includes(res.status)) return new LinkExpiredError(`Link expired (HTTP ${res.status}), getting a new one`);
  if (!res.ok) return new Error(`HTTP ${res.status}`);
  if (/text\/html/i.test(res.headers.get('content-type') || '')) {
    return new LinkExpiredError('Hoster returned a web page instead of the file, getting a new link');
  }
  return null;
}
