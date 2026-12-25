// Tiny JSON persistence in the OS user-data folder.
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

function file(name: string): string {
  return path.join(app.getPath('userData'), name);
}

export function read<T>(name: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file(name), 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export function write(name: string, data: unknown): void {
  const target = file(name);
  const tmp = target + '.tmp';
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, target); // atomic replace so a crash never leaves half a file
}

const DEFAULT_SETTINGS: Settings = {
  mode: 'ask', // 'ask' | 'download' | 'links'
  downloadDir: '',
  concurrency: 3,
  connections: 4,
  resolveConcurrency: 2,
  subfolderPerGame: true,
  closeToTray: true, // the close button hides the window to the tray; quit from the tray menu
  trayHintShown: false, // the "still running in the tray" notice was shown once
  preventSleep: false, // keep the computer awake while downloads run or wait for the schedule
  scheduleEnabled: false,
  scheduleStart: '00:00',
  scheduleEnd: '07:00',
  scheduleDays: [0, 1, 2, 3, 4, 5, 6], // 0 = Sunday
  speedLimit: 0, // MB/s, 0 = no limit
  dailyLimit: 0, // GB a day, 0 = no limit
  watchClipboard: true,
};

// The download queue asks for settings every second, so keep them in memory.
let cache: Settings | null = null;

export function getSettings(): Settings {
  if (!cache) {
    cache = { ...DEFAULT_SETTINGS, ...read<Partial<Settings>>('settings.json', {}) };
    if (!cache.downloadDir) cache.downloadDir = path.join(app.getPath('downloads'), 'FR Downloader');
  }
  const days = Array.isArray(cache.scheduleDays) ? cache.scheduleDays : DEFAULT_SETTINGS.scheduleDays;
  return { ...cache, scheduleDays: [...days] };
}

export function saveSettings(patch: SettingsPatch): Settings {
  const merged = { ...getSettings(), ...patch };
  const next: Settings = { ...merged, concurrency: 0, connections: 0, resolveConcurrency: 0, speedLimit: 0, dailyLimit: 0 };
  next.concurrency = clampInt(merged.concurrency, 1, 8, 3);
  next.connections = clampInt(merged.connections, 1, 8, 4);
  next.resolveConcurrency = clampInt(merged.resolveConcurrency, 1, 4, 2);
  next.speedLimit = clampNum(merged.speedLimit, 0, 10000, 0);
  next.dailyLimit = clampNum(merged.dailyLimit, 0, 100000, 0);
  next.watchClipboard = !!next.watchClipboard;
  next.subfolderPerGame = !!next.subfolderPerGame;
  next.preventSleep = !!next.preventSleep;
  next.closeToTray = !!next.closeToTray;
  next.scheduleEnabled = !!next.scheduleEnabled;
  next.scheduleStart = cleanTime(next.scheduleStart, DEFAULT_SETTINGS.scheduleStart);
  next.scheduleEnd = cleanTime(next.scheduleEnd, DEFAULT_SETTINGS.scheduleEnd);
  const days = Array.isArray(next.scheduleDays) ? next.scheduleDays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) : [];
  next.scheduleDays = days.length ? [...new Set(days)].sort((a, b) => a - b) : [...DEFAULT_SETTINGS.scheduleDays];
  write('settings.json', next);
  cache = next;
  return getSettings();
}

function cleanTime(v: unknown, dflt: string): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(v || ''));
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return dflt;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

function clampNum(v: unknown, min: number, max: number, dflt: number): number {
  const n = parseFloat(String(v).replace(',', '.'));
  if (!isFinite(n)) return dflt;
  return Math.round(Math.min(max, Math.max(min, n)) * 10) / 10;
}

function clampInt(v: unknown, min: number, max: number, dflt: number): number {
  const n = parseInt(String(v), 10);
  if (Number.isNaN(n)) return dflt;
  return Math.min(max, Math.max(min, n));
}
