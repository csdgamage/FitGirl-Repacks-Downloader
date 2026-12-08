const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);
const on = (channel) => (cb) => {
  const listener = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  getSettings: invoke('settings:get'),
  saveSettings: invoke('settings:save'),
  chooseDir: invoke('dialog:chooseDir'),
  scrape: invoke('page:scrape'),
  resolveLinks: invoke('links:resolve'),
  cancelLinks: invoke('links:cancel'),
  saveLinks: invoke('links:save'),
  copy: invoke('clipboard:write'),
  listDownloads: invoke('downloads:list'),
  addDownloads: invoke('downloads:add'),
  downloadAction: (id, action) => ipcRenderer.invoke('downloads:action', { id, action }),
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
});
