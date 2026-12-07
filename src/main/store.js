// Tiny JSON persistence in the OS user-data folder.
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

function file(name) {
  return path.join(app.getPath('userData'), name);
}

function read(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file(name), 'utf8'));
  } catch {
    return fallback;
  }
}

function write(name, data) {
  const target = file(name);
  const tmp = target + '.tmp';
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, target); // atomic replace so a crash never leaves half a file
}

const DEFAULT_SETTINGS = {
  mode: 'ask', // 'ask' | 'download' | 'links'
  downloadDir: '',
  concurrency: 3,
  resolveConcurrency: 2,
  subfolderPerGame: true,
};

function getSettings() {
  const s = { ...DEFAULT_SETTINGS, ...read('settings.json', {}) };
  if (!s.downloadDir) s.downloadDir = path.join(app.getPath('downloads'), 'FR Downloader');
  return s;
}

function saveSettings(patch) {
  const next = { ...getSettings(), ...patch };
  next.concurrency = clampInt(next.concurrency, 1, 8, 3);
  next.resolveConcurrency = clampInt(next.resolveConcurrency, 1, 4, 2);
  write('settings.json', next);
  return next;
}

function clampInt(v, min, max, dflt) {
  const n = parseInt(v, 10);
  if (Number.isNaN(n)) return dflt;
  return Math.min(max, Math.max(min, n));
}

module.exports = { read, write, getSettings, saveSettings };
