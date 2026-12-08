// The bridge between the window and the main process, exposed as `window.api`.
// The window runs sandboxed: this file can only load 'electron', so it must not import local files
// (the shared types are global declarations, which need no import).
import { contextBridge, ipcRenderer } from 'electron';

const invoke =
  <K extends InvokeChannel>(channel: K) =>
  (...args: IpcInvoke[K][0]) =>
    ipcRenderer.invoke(channel, ...args) as Promise<IpcInvoke[K][1]>;

const on =
  <K extends EventChannel>(channel: K) =>
  (cb: (payload: IpcEvents[K]) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, payload: IpcEvents[K]) => cb(payload);
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  };

const api: Api = {
  platform: process.platform,
  getSettings: invoke('settings:get'),
  saveSettings: invoke('settings:save'),
  chooseDir: invoke('dialog:chooseDir'),
  scrape: invoke('page:scrape'),
  getSizes: invoke('page:sizes'),
  search: invoke('page:search'),
  loadImage: invoke('page:image'),
  readClipboard: invoke('clipboard:read'),
  gameAction: (game, action) => invoke('downloads:game')({ game, action }),
  setLimitOverride: invoke('limit:override'),
  onSizeProgress: on('sizes:progress'),
  resolveLinks: invoke('links:resolve'),
  cancelLinks: invoke('links:cancel'),
  saveLinks: invoke('links:save'),
  copy: invoke('clipboard:write'),
  listDownloads: invoke('downloads:list'),
  addDownloads: invoke('downloads:add'),
  setDownloadSizes: invoke('downloads:sizes'),
  diskSpace: invoke('disk:space'),
  downloadAction: (id, action) => invoke('downloads:action')({ id, action }),
  bulk: invoke('downloads:bulk'),
  openPath: invoke('shell:openPath'),
  showItem: invoke('shell:showItem'),
  openExternal: invoke('shell:openExternal'),
  openDebug: invoke('shell:openDebug'),
  onDownloads: on('downloads:update'),
  onLinkProgress: on('links:progress'),
  onToast: on('toast'),
  getUpdateState: invoke('update:get'),
  checkForUpdates: invoke('update:check'),
  installUpdate: invoke('update:install'),
  openReleasePage: invoke('update:openPage'),
  onUpdateState: on('update:state'),
  getSchedule: invoke('schedule:get'),
  setScheduleOverride: invoke('schedule:override'),
  onSchedule: on('schedule:update'),
};

contextBridge.exposeInMainWorld('api', api);
