// Checks GitHub Releases for a newer version.
// Windows (installer) and Linux (AppImage) download it in the background and install it on restart.
// Other builds only announce it and link to the release page:
//   - macOS builds are unsigned, and macOS refuses to self-update unsigned apps;
//   - the Windows portable .exe and the .deb package can't replace themselves.
import { app, shell } from 'electron';

const RELEASES_URL = 'https://github.com/csdgamage/FitGirl-Repacks-Downloader/releases/latest';
const FIRST_CHECK_MS = 10 * 1000;
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

export interface Updater {
  getState(): UpdateState;
  check(): Promise<UpdateState>;
  install(): void;
  openReleasePage(): Promise<void>;
}

type Send = <K extends EventChannel>(channel: K, payload: IpcEvents[K]) => void;

function canSelfInstall(): boolean {
  if (process.platform === 'win32') return !process.env.PORTABLE_EXECUTABLE_DIR;
  if (process.platform === 'linux') return !!process.env.APPIMAGE;
  return false;
}

export function setupUpdater({ send }: { send: Send }): Updater {
  let state: UpdateState = { status: 'idle', current: app.getVersion(), latest: null, percent: 0, error: null };
  const set = (patch: Partial<UpdateState>) => {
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

  // Loaded only in packaged builds: it isn't needed (and complains) when running from source.
  const { autoUpdater } = require('electron-updater') as typeof import('electron-updater');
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

  let checking: Promise<unknown> | null = null;
  async function check(): Promise<UpdateState> {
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
