const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, session, Notification, powerSaveBlocker } = require('electron');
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
  manager.on('schedule', (state) => {
    send('schedule:update', state);
    updateProgressBar();
    keepAwake();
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
      new Notification({
        title: 'FR Downloader',
        body: failed ? `Downloads finished, ${failed} failed.` : 'All downloads finished.',
      }).show();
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
app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.whenReady().then(() => {
  setupSession();
  updater = setupUpdater({ send });
  registerIpc();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

let quitting = false;
app.on('before-quit', async (e) => {
  if (quitting || !manager) return;
  e.preventDefault();
  quitting = true;
  await manager.shutdown(); // keep .part files so downloads resume next launch
  app.quit();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
