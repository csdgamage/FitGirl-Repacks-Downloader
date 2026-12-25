// Unfinished downloads on disk.
//
// A file is fetched over several connections, so it fills up in several places at once and its size
// says nothing about how much has arrived. Next to the data (NAME.partial) a small map
// (NAME.partial.json) lists the ranges that are still missing. The map may lag behind the data,
// never the other way round: after a crash some bytes are fetched again, but no hole is ever kept.
//
// Versions up to 1.1.1 wrote NAME.part, front to back, without a map. Those are taken over, and the
// new name keeps an older version from mistaking a file with holes for its own.

import fs from 'node:fs';

/** Bytes [from, to) are missing. to = null: up to the end, wherever that is (size not known yet). */
export interface Gap {
  from: number;
  to: number | null;
}

export interface PartMap {
  total: number; // 0 = not known yet
  etag: string; // '' = the hoster sent none
  gaps: Gap[];
}

const dataPath = (savePath: string) => savePath + '.partial';
const mapPath = (savePath: string) => savePath + '.partial.json';
const oldPath = (savePath: string) => savePath + '.part';

export function fileSize(p: string): number {
  try {
    return fs.statSync(p).size;
  } catch {
    return 0;
  }
}

function readMap(savePath: string): PartMap | null {
  try {
    const m = JSON.parse(fs.readFileSync(mapPath(savePath), 'utf8')) as PartMap;
    const ok =
      Number.isSafeInteger(m.total) &&
      Array.isArray(m.gaps) &&
      m.gaps.every((g) => Number.isSafeInteger(g.from) && g.from >= 0 && (g.to === null ? !m.total : g.to > g.from && g.to <= m.total));
    return ok && fs.existsSync(dataPath(savePath)) ? { total: m.total, etag: String(m.etag || ''), gaps: m.gaps } : null;
  } catch {
    return null;
  }
}

/** Bytes that have arrived, according to the map. */
export function arrived(m: PartMap): number {
  if (!m.total) return m.gaps[0]?.from ?? 0;
  return m.total - m.gaps.reduce((a, g) => a + ((g.to ?? m.total) - g.from), 0);
}

/** How much of an unfinished download is on disk. */
export function savedBytes(savePath: string): number {
  const m = readMap(savePath);
  return m ? arrived(m) : fileSize(oldPath(savePath));
}

/** The path of the unfinished download's data, if there is one. */
export function partialPath(savePath: string): string | null {
  return [dataPath(savePath), oldPath(savePath)].find((p) => fs.existsSync(p)) ?? null;
}

/** An unfinished download, open for writing. */
export class PartFile {
  private saving: Promise<void> = Promise.resolve();

  private constructor(
    private readonly savePath: string,
    private readonly fh: fs.promises.FileHandle,
    readonly map: PartMap
  ) {}

  /** Continues what is on disk (also a .part file of an older version), or starts a new file. */
  static async open(savePath: string): Promise<PartFile> {
    let map = readMap(savePath);
    if (!map) {
      const old = fileSize(oldPath(savePath));
      map = { total: 0, etag: '', gaps: [{ from: old, to: null }] };
      await fs.promises.rm(dataPath(savePath), { force: true });
      await writeMap(savePath, map); // the map first: data without a map would be started over
      if (old) await fs.promises.rename(oldPath(savePath), dataPath(savePath));
    }
    // Not 'a': on Linux, appending ignores the position to write at.
    const fh = await fs.promises.open(dataPath(savePath), fs.constants.O_RDWR | fs.constants.O_CREAT, 0o666);
    return new PartFile(savePath, fh, map);
  }

  async write(buf: Uint8Array, at: number): Promise<void> {
    for (let i = 0; i < buf.length; ) {
      const { bytesWritten } = await this.fh.write(buf, i, buf.length - i, at + i);
      i += bytesWritten;
    }
  }

  /** Forgets everything that arrived. */
  async reset(): Promise<void> {
    Object.assign(this.map, { total: 0, etag: '', gaps: [{ from: 0, to: null }] } satisfies PartMap);
    await this.save();
    await this.fh.truncate(0);
  }

  /** Saves the map. `gaps` may only leave out bytes that write() has finished with. */
  save(): Promise<void> {
    this.saving = this.saving.catch(() => {}).then(async () => {
      const copy: PartMap = { ...this.map, gaps: this.map.gaps.filter((g) => g.to === null || g.from < g.to).map(({ from, to }) => ({ from, to })) };
      await this.fh.datasync(); // the data has to reach the disk before the map says so
      await writeMap(this.savePath, copy);
    });
    return this.saving;
  }

  async close(): Promise<void> {
    await this.saving.catch(() => {});
    await this.fh.close();
  }

  /** Complete and closed: gives the file its real name. */
  finish(): void {
    fs.renameSync(dataPath(this.savePath), this.savePath);
    fs.rmSync(mapPath(this.savePath), { force: true });
  }
}

async function writeMap(savePath: string, m: PartMap): Promise<void> {
  const tmp = mapPath(savePath) + '.tmp';
  await fs.promises.writeFile(tmp, JSON.stringify(m));
  await fs.promises.rename(tmp, mapPath(savePath));
}

export async function discard(savePath: string): Promise<void> {
  for (const p of [dataPath(savePath), mapPath(savePath), oldPath(savePath)]) await fs.promises.rm(p, { force: true }).catch(() => {});
}
