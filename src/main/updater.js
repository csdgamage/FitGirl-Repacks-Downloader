// Checks GitHub Releases for a newer version.
// Windows (installer) and Linux (AppImage) download it in the background and install it on restart.
// Other builds only announce it and link to the release page:
//   - macOS builds are unsigned, and macOS refuses to self-update unsigned apps;
//   - the Windows portable .exe and the .deb package can't replace themselves.
const { app, shell } = require('electron');

const RELEASES_URL = 'https://github.com/csdgamage/FitGirl-Repacks-Downloader/releases/latest';
const FIRST_CHECK_MS = 10 * 1000;
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

function canSelfInstall() {
  if (process.platform === 'win32') return !process.env.PORTABLE_EXECUTABLE_DIR;
  if (process.platform === 'linux') return !!process.env.APPIMAGE;
  return false;
}

function setupUpdater({ send }) {
  let state = { status: 'idle', current: app.getVersion(), latest: null, percent: 0, error: null };
  const set = (patch) => {
    state = { ...state, ...patch };
    send('update:state', state);
  };

  if (!app.isPackaged) {
    state.status = 'dev';
    return {
      getState: () => state,
      check: async () => state,
      install: () => {},
      openReleasePage: () => shell.openExternal(RELEASES_URL),
    };
  }

  const { autoUpdater } = require('electron-updater');
  const selfInstall = canSelfInstall();
  autoUpdater.autoDownload = selfInstall;
  autoUpdater.autoInstallOnAppQuit = selfInstall;
  autoUpdater.logger = null;

  autoUpdater.on('checking-for-update', () => {
    if (!['downloading', 'ready'].includes(state.status)) set({ status: 'checking', error: null });
  });
  autoUpdater.on('update-not-available', () => set({ status: 'latest' }));
  autoUpdater.on('update-available', (info) =>
    set({ status: selfInstall ? 'downloading' : 'available', latest: info.version, percent: 0 })
  );
  autoUpdater.on('download-progress', (p) => set({ status: 'downloading', percent: Math.floor(p.percent || 0) }));
  autoUpdater.on('update-downloaded', (info) => set({ status: 'ready', latest: info.version, percent: 100 }));
  autoUpdater.on('error', (err) => {
    // A finished download stays installable even if a later check fails (e.g. offline).
    if (state.status !== 'ready') set({ status: 'error', error: String(err?.message || err).split('\n')[0] });
  });

  let checking = null;
  async function check() {
    if (state.status === 'ready' || state.status === 'downloading') return state;
    if (!checking) {
      checking = autoUpdater
        .checkForUpdates()
        .catch(() => {}) // reported through the 'error' event
        .finally(() => (checking = null));
    }
    await checking;
    // Some builds can't use the updater at all (e.g. the unpacked Linux folder); the check then ends silently.
    if (state.status === 'checking') set({ status: 'idle' });
    return state;
  }

  setTimeout(check, FIRST_CHECK_MS);
  setInterval(check, CHECK_EVERY_MS).unref?.();

  return {
    getState: () => state,
    check,
    // Quits (the before-quit handler pauses downloads and keeps .part files), installs, and relaunches.
    install: () => {
      if (state.status === 'ready') autoUpdater.quitAndInstall(true, true);
    },
    openReleasePage: () => shell.openExternal(RELEASES_URL),
  };
}

module.exports = { setupUpdater };
