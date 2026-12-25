import path from 'node:path';
import fs from 'node:fs';
import {
  app, BrowserWindow, ipcMain, dialog, shell, clipboard, session, Notification, powerSaveBlocker, powerMonitor, Tray, Menu, nativeImage, screen,
  type Session,
} from 'electron';
import * as store from './store';
import { scrape, search } from './scraper';
import { Resolver } from './resolver';
import { SizeProbe } from './sizes';
import { DownloadManager, sanitize } from './downloader';
import { partialPath } from './partfile';
import { setupUpdater, type Updater } from './updater';
import { defaultBounds, fitsOnScreen, minSizeFor } from './windowSize';

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

// No Encrypted Client Hello. Chromium uses it when DNS returns the hoster's HTTPS record (with
// DNS-over-HTTPS, and possibly with Chromium's own DNS, the macOS default), and then Cloudflare puts
// a human check in front of every file page, so links time out or the window pops up.
// Must be set before the app is ready.
app.commandLine.appendSwitch('disable-features', 'EncryptedClientHello');

// Set up in whenReady(), before any window or IPC call can use them.
let win: BrowserWindow | null = null;
let ses: Session;
let resolver: Resolver;
let sizes: SizeProbe;
let manager: DownloadManager;
let updater: Updater;
let linkJob: AbortController | null = null; // current "links only" resolve job
let sizeJob: AbortController | null = null; // current file-size lookup (one per repack page)
let tray: Tray | null = null;
let quitting = false; // true once the user really quits: closing the window then ends the app

/** Sends an event to the window; the channel and its payload are checked against IpcEvents. */
function send<K extends EventChannel>(channel: K, payload: IpcEvents[K]): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

/** Answers a window request; the channel, arguments and result are checked against IpcInvoke. */
function handle<K extends InvokeChannel>(
  channel: K,
  fn: (...args: IpcInvoke[K][0]) => IpcInvoke[K][1] | Promise<IpcInvoke[K][1]>
): void {
  ipcMain.handle(channel, (_e, ...args) => fn(...(args as IpcInvoke[K][0])));
}

const LIVE: TaskStatus[] = ['downloading', 'resolving', 'queued'];
const isLive = (t: Task) => LIVE.includes(t.status);

/**
 * How big each part is: exact once its download starts; before that, the size its hoster page
 * shows; failing both, the average of the parts whose size is known.
 */
function partSizes(tasks: Task[]): (t: Task) => number {
  const known = tasks.map((t) => t.total || t.expected || 0).filter((n) => n > 0);
  const avg = known.length ? known.reduce((a, n) => a + n, 0) / known.length : 0;
  return (t) => t.total || t.expected || Math.max(avg, t.received || 0);
}

/** The closest folder that exists: the download folder may not be created yet. */
function existingDir(p: string): string {
  let d = path.resolve(p);
  while (!fs.existsSync(d)) {
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  return d;
}

/**
 * Free space on the drive of the download folder, what the unfinished downloads on that drive
 * still need, and how much of the given files is already saved.
 */
async function diskSpace({ title, names }: DiskSpaceRequest): Promise<DiskSpace> {
  const base = existingDir(manager.targetDir(title || ''));
  let free: number | null = null;
  let dev: number | null = null;
  try {
    const st = await fs.promises.statfs(base);
    free = st.bavail * st.bsize;
    dev = (await fs.promises.stat(base)).dev;
  } catch {}
  const sizeOf = partSizes(manager.tasks);
  const devs = new Map<string, number | null>(); // folder -> drive
  let queued = 0;
  for (const t of manager.tasks) {
    if (t.status === 'done') continue;
    const folder = path.dirname(t.savePath);
    if (!devs.has(folder)) {
      try {
        devs.set(folder, fs.statSync(existingDir(folder)).dev);
      } catch {
        devs.set(folder, null);
      }
    }
    if (dev !== null && devs.get(folder) === dev) queued += Math.max(0, sizeOf(t) - (t.received || 0));
  }
  return { free, queued, onDisk: manager.onDisk(title || '', names || []) };
}

/** A picture from the web as a data: URL (the window's security policy only shows local images). */
async function loadImage(url: string): Promise<string | null> {
  if (!/^https?:\/\//i.test(url)) return null;
  try {
    const res = await ses.fetch(url);
    const type = res.headers.get('content-type') || '';
    if (!res.ok || !/^image\/(jpeg|png|webp|gif|avif)/i.test(type)) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 5 * 1024 * 1024) return null;
    return `data:${type.split(';')[0]};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

// ---------- window size ----------
interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized?: boolean;
}

/**
 * Where the window opens: where the user left it last time, if that still fits on a screen.
 * The first time, it fills most of the screen it opens on (see windowSize.ts), never more.
 */
function windowBounds(): WindowState {
  const saved = store.read<WindowState | null>('window.json', null);
  if (saved && saved.x !== undefined && saved.y !== undefined && saved.width >= 400 && saved.height >= 300) {
    const b = { x: saved.x, y: saved.y, width: saved.width, height: saved.height };
    if (fitsOnScreen(b, screen.getAllDisplays().map((d) => d.workArea))) return saved;
  }
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  return { ...defaultBounds(area), maximized: !!saved?.maximized };
}

/** Remembers the window's size and place (the normal size, also while maximized). */
function trackWindowState(w: BrowserWindow): void {
  let timer: NodeJS.Timeout | null = null;
  const save = () => {
    if (w.isDestroyed() || w.isMinimized() || w.isFullScreen()) return;
    const b = w.getNormalBounds();
    store.write('window.json', { x: b.x, y: b.y, width: b.width, height: b.height, maximized: w.isMaximized() } satisfies WindowState);
  };
  const later = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(save, 600);
  };
  w.on('resize', later);
  w.on('move', later);
  w.on('maximize', later);
  w.on('unmaximize', later);
  w.on('close', () => {
    if (timer) clearTimeout(timer);
    save();
  });
}

function createWindow(): BrowserWindow {
  const bounds = windowBounds();
  const area = screen.getDisplayMatching({ x: bounds.x ?? 0, y: bounds.y ?? 0, width: bounds.width, height: bounds.height }).workArea;
  const min = minSizeFor(area); // a small or scaled-up laptop screen can be under 820 x 600
  const w = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: min.width,
    minHeight: min.height,
    backgroundColor: '#090b10',
    title: 'FR Downloader',
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win = w;
  if (bounds.maximized) w.maximize();
  trackWindowState(w);
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  void w.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  // Closing the window hides it to the tray; downloads keep going. Quit from the tray menu.
  w.on('close', (e) => {
    if (quitting || !tray || !store.getSettings().closeToTray) return;
    e.preventDefault();
    w.hide();
    if (process.platform === 'darwin') app.dock?.hide();
    tellAboutTrayOnce();
  });
  w.on('session-end', () => (quitting = true)); // Windows is logging off or shutting down
  return w;
}

function showWindow(): void {
  if (!win || win.isDestroyed()) {
    createWindow();
    return;
  }
  if (process.platform === 'darwin') void app.dock?.show();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function quitApp(): void {
  quitting = true;
  app.quit();
}

function tellAboutTrayOnce(): void {
  if (store.getSettings().trayHintShown) return;
  store.saveSettings({ trayHintShown: true });
  if (!Notification.isSupported()) return;
  const where = process.platform === 'darwin' ? 'menu bar' : 'tray';
  const n = new Notification({
    title: 'FR Downloader is still running',
    body: `Downloads continue in the background. To quit, use the FR Downloader icon in the ${where}.`,
  });
  n.on('click', showWindow);
  n.show();
}

// ---------- tray ----------
function trayImage(): Electron.NativeImage {
  const dir = path.join(__dirname, '..', 'assets');
  if (process.platform === 'darwin') {
    const img = nativeImage.createFromPath(path.join(dir, 'trayTemplate.png')); // picks up @2x itself
    img.setTemplateImage(true);
    return img;
  }
  if (process.platform === 'win32') {
    const img = nativeImage.createFromPath(path.join(dir, 'tray-16.png'));
    img.addRepresentation({ scaleFactor: 2, buffer: fs.readFileSync(path.join(dir, 'tray-32.png')) });
    return img;
  }
  return nativeImage.createFromPath(path.join(dir, 'tray-32.png')); // the Linux panel scales it
}

// One line about the queue, for the tray's tooltip and menu.
function queueStatus(): { text: string; live: Task[] } {
  const tasks = manager.tasks;
  const live = tasks.filter(isLive);
  if (!live.length) {
    if (tasks.length && tasks.every((t) => t.status === 'done')) return { text: 'All downloads finished', live };
    const paused = tasks.filter((t) => t.status === 'paused').length;
    return { text: paused ? `${paused} paused` : 'No active downloads', live };
  }
  const sc = manager.scheduleState();
  if (sc.limitReached) return { text: `${live.length} waiting: daily limit reached`, live };
  if (!manager.canRun()) {
    const at = new Date(sc.nextChange || Date.now()).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return { text: `${live.length} waiting for the schedule (${at})`, live };
  }
  const sizeOf = partSizes(tasks);
  const total = live.reduce((a, t) => a + sizeOf(t), 0);
  const got = live.reduce((a, t) => a + (t.received || 0), 0);
  const speed = tasks.reduce((a, t) => a + (t.status === 'downloading' ? t.speed || 0 : 0), 0);
  const pct = total ? Math.floor((got / total) * 100) : 0;
  return { text: `Downloading ${live.length} ${live.length === 1 ? 'file' : 'files'}: ${pct}%, ${formatSpeed(speed)}`, live };
}

function formatSpeed(n: number): string {
  const u = ['B/s', 'KB/s', 'MB/s', 'GB/s'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(i >= 2 ? 1 : 0)} ${u[i]}`;
}

let trayMenuKey = '';
let trayTimer: NodeJS.Timeout | null = null;
function updateTray(): void {
  if (!tray || trayTimer) return;
  // Rebuilding a tray menu is slow on some Linux desktops: at most once every 2 seconds.
  trayTimer = setTimeout(() => {
    trayTimer = null;
    if (!tray || tray.isDestroyed()) return;
    const { text, live } = queueStatus();
    const t = tray;
    t.setToolTip(`FR Downloader\n${text}`);
    const canPause = live.length > 0;
    const canResume = manager.tasks.some((t) => ['paused', 'error'].includes(t.status));
    const key = [text, canPause, canResume].join('|');
    if (key === trayMenuKey) return;
    trayMenuKey = key;
    t.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open FR Downloader', click: showWindow },
        { type: 'separator' },
        { label: text, enabled: false },
        { label: 'Pause all', enabled: canPause, click: () => manager.bulk('pauseAll') },
        { label: 'Resume all', enabled: canResume, click: () => manager.bulk('resumeAll') },
        { type: 'separator' },
        { label: 'Quit FR Downloader', click: quitApp },
      ])
    );
  }, trayMenuKey ? 2000 : 0);
}

function createTray(): void {
  try {
    tray = new Tray(trayImage());
  } catch {
    tray = null; // no tray on this desktop: closing the window quits as before
    return;
  }
  tray.setToolTip('FR Downloader');
  // Windows and most Linux panels: a left click opens the window. (macOS opens the menu.)
  if (process.platform !== 'darwin') tray.on('click', showWindow);
  updateTray();
}

function setupSession(): void {
  // DNS. Chromium's own resolver (on by default only on macOS) can miss DNS that macOS gets from
  // VPNs, profiles or split DNS, so the hoster never loads: use the system resolver instead.
  // DNS-over-HTTPS is tried first because many providers block the hoster's name in plain DNS;
  // "automatic" falls back to normal DNS when the DoH servers can't be reached.
  app.configureHostResolver({
    enableBuiltInResolver: false,
    secureDnsMode: 'automatic',
    secureDnsServers: ['https://cloudflare-dns.com/dns-query', 'https://dns.google/dns-query'],
  });

  // One persistent browser session for page fetches, hoster pages and downloads,
  // so the Cloudflare clearance cookie is shared by all of them.
  ses = session.fromPartition('persist:hoster');
  const ua = app.userAgentFallback.replace(/\s(?:Electron|fr-downloader|FR Downloader)\/\S+/gi, '');
  ses.setUserAgent(ua);
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));

  resolver = new Resolver(ses, {
    onNeedsUser: (reason) =>
      send('toast', {
        kind: 'warn',
        text:
          reason === 'challenge'
            ? 'Cloudflare wants a check. Finish it in the window that just opened; it closes by itself.'
            : 'The link did not come through automatically. Press DOWNLOAD (or tick the check box) in the window that just opened.',
      }),
  });
  sizes = new SizeProbe(ses);
  manager = new DownloadManager({ ses, resolver, getSettings: store.getSettings });

  let pending = false;
  manager.on('update', () => {
    if (pending) return;
    pending = true;
    setTimeout(() => {
      pending = false;
      send('downloads:update', manager.snapshot());
      updateProgressBar();
    }, 250);
  });
  manager.on('update', notifyWhenAllDone());
  manager.on('update', keepAwake);
  manager.on('update', updateTray);
  manager.on('schedule', (state) => {
    send('schedule:update', state);
    updateProgressBar();
    keepAwake();
    updateTray();
  });
}

// "Keep the computer awake": block system sleep (the screen may still turn off) while parts are
// downloading or waiting in the queue, including the wait for the schedule's start time.
let sleepBlocker: number | null = null;
function keepAwake(): void {
  const want = store.getSettings().preventSleep && manager.tasks.some(isLive);
  const on = sleepBlocker !== null && powerSaveBlocker.isStarted(sleepBlocker);
  if (want && !on) sleepBlocker = powerSaveBlocker.start('prevent-app-suspension');
  if (!want && on && sleepBlocker !== null) {
    powerSaveBlocker.stop(sleepBlocker);
    sleepBlocker = null;
  }
}

function updateProgressBar(): void {
  if (!win || win.isDestroyed()) return;
  const live = manager.tasks.filter(isLive);
  if (!live.length) return win.setProgressBar(-1);
  const sizeOf = partSizes(manager.tasks);
  const total = live.reduce((a, t) => a + sizeOf(t), 0);
  const got = live.reduce((a, t) => a + (t.received || 0), 0);
  win.setProgressBar(total ? Math.min(1, got / total) : 2); // 2 = indeterminate
}

function notifyWhenAllDone(): () => void {
  let wasBusy = false;
  return () => {
    const busy = manager.tasks.some(isLive);
    if (wasBusy && !busy && manager.tasks.length && Notification.isSupported()) {
      const failed = manager.tasks.filter((t) => t.status === 'error').length;
      const n = new Notification({
        title: 'FR Downloader',
        body: failed ? `Downloads finished, ${failed} failed.` : 'All downloads finished.',
      });
      n.on('click', showWindow);
      n.show();
    }
    wasBusy = busy;
  };
}

async function fetchText(url: string): Promise<string> {
  const res = await ses.fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Page returned HTTP ${res.status}`);
  return res.text();
}

// ---------- IPC ----------
function registerIpc(): void {
  handle('settings:get', () => store.getSettings());
  handle('settings:save', (patch) => {
    const s = store.saveSettings(patch || {});
    manager.checkSchedule(true);
    keepAwake();
    return s;
  });

  handle('schedule:get', () => manager.scheduleState());
  handle('schedule:override', (on) => manager.setOverride(on));

  handle('dialog:chooseDir', async () => {
    const opts: Electron.OpenDialogOptions = {
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: store.getSettings().downloadDir,
    };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });

  handle('page:scrape', (input) => scrape(input, fetchText));
  handle('page:search', (query, page) => search(query, page, fetchText));
  handle('page:image', (url) => loadImage(url));

  // Sizes of a few sample files (the interface estimates the rest). A new page cancels the last lookup.
  handle('page:sizes', async (pageUrls) => {
    if (sizeJob) sizeJob.abort();
    const job = new AbortController();
    sizeJob = job;
    const queue = [...pageUrls];
    const results: Record<string, number | null> = {};
    const workers = Array.from({ length: 3 }, async () => {
      while (queue.length && !job.signal.aborted) {
        const pageUrl = queue.shift();
        if (!pageUrl) break;
        const bytes = await sizes.size(pageUrl, job.signal).catch(() => null);
        if (job.signal.aborted) break;
        results[pageUrl] = bytes;
        send('sizes:progress', { pageUrl, bytes });
      }
    });
    await Promise.all(workers);
    if (sizeJob === job) sizeJob = null;
    return results;
  });

  // "Links only" mode: resolve direct links without downloading.
  handle('links:resolve', async (pageUrls) => {
    if (linkJob) linkJob.abort();
    const job = new AbortController();
    linkJob = job;
    const queue = [...pageUrls];
    const results: ResolveOutcome['results'] = {};
    const workers = Array.from({ length: store.getSettings().resolveConcurrency }, async () => {
      while (queue.length && !job.signal.aborted) {
        const pageUrl = queue.shift();
        if (!pageUrl) break;
        send('links:progress', { pageUrl, state: 'resolving' });
        try {
          const dl = await resolver.resolve(pageUrl, { signal: job.signal });
          results[pageUrl] = { dl };
          send('links:progress', { pageUrl, state: 'done', dl });
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          results[pageUrl] = { error };
          send('links:progress', { pageUrl, state: 'error', error });
        }
      }
    });
    await Promise.all(workers);
    if (linkJob === job) linkJob = null;
    return { results, cancelled: job.signal.aborted };
  });
  handle('links:cancel', () => {
    if (linkJob) linkJob.abort();
  });

  handle('links:save', async ({ text, title }) => {
    const opts: Electron.SaveDialogOptions = {
      defaultPath: path.join(app.getPath('downloads'), `${sanitize(title || 'links')}.txt`),
      filters: [{ name: 'Text', extensions: ['txt'] }],
    };
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, text.endsWith('\n') ? text : text + '\n');
    return r.filePath;
  });

  handle('clipboard:write', (text) => clipboard.writeText(String(text)));
  handle('clipboard:read', async () => (await clipboard.readText()).slice(0, 20000));

  handle('downloads:list', () => manager.snapshot());
  handle('downloads:add', (payload) => manager.add(payload));
  handle('downloads:sizes', (sizes) => manager.setExpected(sizes || {}));
  handle('disk:space', (req) => diskSpace(req));
  handle('downloads:action', ({ id, action }) => manager.action(id, action));
  handle('downloads:bulk', (action) => manager.bulk(action));
  handle('downloads:game', ({ game, action }) => manager.gameAction(game, action));
  handle('limit:override', (on) => manager.setLimitOverride(on));

  handle('shell:openPath', (p) => {
    fs.mkdirSync(p, { recursive: true });
    return shell.openPath(p);
  });
  handle('shell:showItem', (p) => {
    if (fs.existsSync(p)) shell.showItemInFolder(p);
    else {
      const partial = partialPath(p);
      if (partial) shell.showItemInFolder(partial);
      else void shell.openPath(path.dirname(p));
    }
  });
  handle('shell:openDebug', () => {
    const dir = path.join(app.getPath('userData'), 'debug');
    fs.mkdirSync(dir, { recursive: true });
    return shell.openPath(dir);
  });
  handle('shell:openExternal', async (url) => {
    if (/^https?:\/\//.test(url)) await shell.openExternal(url);
  });

  handle('update:get', () => updater.getState());
  handle('update:check', () => updater.check());
  handle('update:install', () => updater.install());
  handle('update:openPage', () => updater.openReleasePage());
}

// ---------- lifecycle ----------
// Opening the app again brings back the window, also when it is hidden in the tray
// (the only way back on desktops that show no tray icons).
app.on('second-instance', showWindow);

void app.whenReady().then(() => {
  setupSession();
  updater = setupUpdater({ send });
  registerIpc();
  createWindow();
  createTray();
  app.on('activate', showWindow); // macOS: clicking the Dock icon
  // Shutting down or restarting the computer: quit properly instead of hiding to the tray.
  powerMonitor.on('shutdown', quitApp);
});

let shutDown = false;
app.on('before-quit', async (e) => {
  quitting = true; // from here on, closing the window really closes it
  if (shutDown || !manager) return;
  e.preventDefault();
  shutDown = true;
  await manager.shutdown(); // keep .part files so downloads resume next launch
  if (tray && !tray.isDestroyed()) tray.destroy();
  app.quit();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
