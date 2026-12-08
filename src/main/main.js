const path = require('path');
const fs = require('fs');
const {
  app, BrowserWindow, ipcMain, dialog, shell, clipboard, session, Notification, powerSaveBlocker, powerMonitor, Tray, Menu, nativeImage,
} = require('electron');
const store = require('./store');
const { scrape } = require('./scraper');
const { Resolver } = require('./resolver');
const { DownloadManager, sanitize } = require('./downloader');
const { setupUpdater } = require('./updater');

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let win = null;
let ses = null;
let resolver = null;
let manager = null;
let linkJob = null; // current "links only" resolve job
let updater = null;
let tray = null;
let quitting = false; // true once the user really quits: closing the window then ends the app

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 820,
    minHeight: 600,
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
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  // Closing the window hides it to the tray; downloads keep going. Quit from the tray menu.
  win.on('close', (e) => {
    if (quitting || !tray || !store.getSettings().closeToTray) return;
    e.preventDefault();
    win.hide();
    if (process.platform === 'darwin') app.dock?.hide();
    tellAboutTrayOnce();
  });
  win.on('session-end', () => (quitting = true)); // Windows is logging off or shutting down
}

function showWindow() {
  if (!win || win.isDestroyed()) return createWindow();
  if (process.platform === 'darwin') app.dock?.show();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function quitApp() {
  quitting = true;
  app.quit();
}

function tellAboutTrayOnce() {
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
function trayImage() {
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
function queueStatus() {
  const tasks = manager.tasks;
  const live = tasks.filter((t) => ['downloading', 'resolving', 'queued'].includes(t.status));
  if (!live.length) {
    if (tasks.length && tasks.every((t) => t.status === 'done')) return { text: 'All downloads finished', live };
    const paused = tasks.filter((t) => t.status === 'paused').length;
    return { text: paused ? `${paused} paused` : 'No active downloads', live };
  }
  const sc = manager.scheduleState();
  if (!manager.canRun()) {
    const at = new Date(sc.nextChange || Date.now()).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return { text: `${live.length} waiting for the schedule (${at})`, live };
  }
  const known = tasks.filter((t) => t.total);
  const avg = known.length ? known.reduce((a, t) => a + t.total, 0) / known.length : 0;
  const total = live.reduce((a, t) => a + (t.total || Math.max(avg, t.received || 0)), 0);
  const got = live.reduce((a, t) => a + (t.received || 0), 0);
  const speed = tasks.reduce((a, t) => a + (t.status === 'downloading' ? t.speed || 0 : 0), 0);
  const pct = total ? Math.floor((got / total) * 100) : 0;
  return { text: `Downloading ${live.length} ${live.length === 1 ? 'file' : 'files'}: ${pct}%, ${formatSpeed(speed)}`, live };
}

function formatSpeed(n) {
  const u = ['B/s', 'KB/s', 'MB/s', 'GB/s'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(i >= 2 ? 1 : 0)} ${u[i]}`;
}

let trayMenuKey = '';
let trayTimer = null;
function updateTray() {
  if (!tray || trayTimer) return;
  // Rebuilding a tray menu is slow on some Linux desktops: at most once every 2 seconds.
  trayTimer = setTimeout(() => {
    trayTimer = null;
    if (!tray || tray.isDestroyed()) return;
    const { text, live } = queueStatus();
    tray.setToolTip(`FR Downloader\n${text}`);
    const canPause = live.length > 0;
    const canResume = manager.tasks.some((t) => ['paused', 'error'].includes(t.status));
    const key = [text, canPause, canResume].join('|');
    if (key === trayMenuKey) return;
    trayMenuKey = key;
    tray.setContextMenu(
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

function createTray() {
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

function setupSession() {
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
let sleepBlocker = null;
function keepAwake() {
  const want =
    store.getSettings().preventSleep &&
    manager.tasks.some((t) => ['downloading', 'resolving', 'queued'].includes(t.status));
  const on = sleepBlocker !== null && powerSaveBlocker.isStarted(sleepBlocker);
  if (want && !on) sleepBlocker = powerSaveBlocker.start('prevent-app-suspension');
  if (!want && on) {
    powerSaveBlocker.stop(sleepBlocker);
    sleepBlocker = null;
  }
}

function updateProgressBar() {
  if (!win || win.isDestroyed()) return;
  const live = manager.tasks.filter((t) => ['downloading', 'resolving', 'queued'].includes(t.status));
  if (!live.length) return win.setProgressBar(-1);
  // Parts that haven't started have no size yet: count them at the average known part size.
  const known = manager.tasks.filter((t) => t.total);
  const avg = known.length ? known.reduce((a, t) => a + t.total, 0) / known.length : 0;
  const total = live.reduce((a, t) => a + (t.total || Math.max(avg, t.received || 0)), 0);
  const got = live.reduce((a, t) => a + (t.received || 0), 0);
  win.setProgressBar(total ? Math.min(1, got / total) : 2); // 2 = indeterminate
}

function notifyWhenAllDone() {
  let wasBusy = false;
  return () => {
    const busy = manager.tasks.some((t) => ['downloading', 'resolving', 'queued'].includes(t.status));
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

async function fetchText(url) {
  const res = await ses.fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Page returned HTTP ${res.status}`);
  return res.text();
}

// ---------- IPC ----------
function registerIpc() {
  ipcMain.handle('settings:get', () => store.getSettings());
  ipcMain.handle('settings:save', (_e, patch) => {
    const s = store.saveSettings(patch || {});
    manager.checkSchedule(true);
    keepAwake();
    return s;
  });

  ipcMain.handle('schedule:get', () => manager.scheduleState());
  ipcMain.handle('schedule:override', (_e, on) => manager.setOverride(on));

  ipcMain.handle('dialog:chooseDir', async () => {
    const r = await dialog.showOpenDialog(win, {
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: store.getSettings().downloadDir,
    });
    return r.canceled ? null : r.filePaths[0];
  });

  ipcMain.handle('page:scrape', (_e, input) => scrape(input, fetchText));

  // "Links only" mode: resolve direct links without downloading.
  ipcMain.handle('links:resolve', async (_e, pageUrls) => {
    if (linkJob) linkJob.abort();
    const job = new AbortController();
    linkJob = job;
    const queue = [...pageUrls];
    const results = {};
    const workers = Array.from({ length: store.getSettings().resolveConcurrency }, async () => {
      while (queue.length && !job.signal.aborted) {
        const pageUrl = queue.shift();
        send('links:progress', { pageUrl, state: 'resolving' });
        try {
          const dl = await resolver.resolve(pageUrl, { signal: job.signal });
          results[pageUrl] = { dl };
          send('links:progress', { pageUrl, state: 'done', dl });
        } catch (err) {
          results[pageUrl] = { error: err.message };
          send('links:progress', { pageUrl, state: 'error', error: err.message });
        }
      }
    });
    await Promise.all(workers);
    if (linkJob === job) linkJob = null;
    return { results, cancelled: job.signal.aborted };
  });
  ipcMain.handle('links:cancel', () => {
    if (linkJob) linkJob.abort();
  });

  ipcMain.handle('links:save', async (_e, { text, title }) => {
    const r = await dialog.showSaveDialog(win, {
      defaultPath: path.join(app.getPath('downloads'), `${sanitize(title || 'links')}.txt`),
      filters: [{ name: 'Text', extensions: ['txt'] }],
    });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, text.endsWith('\n') ? text : text + '\n');
    return r.filePath;
  });

  ipcMain.handle('clipboard:write', (_e, text) => clipboard.writeText(String(text)));

  ipcMain.handle('downloads:list', () => manager.snapshot());
  ipcMain.handle('downloads:add', (_e, payload) => manager.add(payload));
  ipcMain.handle('downloads:action', (_e, { id, action }) => manager.action(id, action));
  ipcMain.handle('downloads:bulk', (_e, action) => manager.bulk(action));

  ipcMain.handle('shell:openPath', (_e, p) => {
    fs.mkdirSync(p, { recursive: true });
    return shell.openPath(p);
  });
  ipcMain.handle('shell:showItem', (_e, p) => {
    if (fs.existsSync(p)) shell.showItemInFolder(p);
    else if (fs.existsSync(p + '.part')) shell.showItemInFolder(p + '.part');
    else shell.openPath(path.dirname(p));
  });
  ipcMain.handle('shell:openDebug', () => {
    const dir = path.join(app.getPath('userData'), 'debug');
    fs.mkdirSync(dir, { recursive: true });
    return shell.openPath(dir);
  });
  ipcMain.handle('shell:openExternal', (_e, url) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
  });

  ipcMain.handle('update:get', () => updater.getState());
  ipcMain.handle('update:check', () => updater.check());
  ipcMain.handle('update:install', () => updater.install());
  ipcMain.handle('update:openPage', () => updater.openReleasePage());
}

// ---------- lifecycle ----------
// Opening the app again brings back the window, also when it is hidden in the tray
// (the only way back on desktops that show no tray icons).
app.on('second-instance', showWindow);

app.whenReady().then(() => {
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
