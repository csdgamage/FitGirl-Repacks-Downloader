// Types shared by the main process, the preload bridge and the interface.
//
// This is a global declaration file (no imports or exports): the interface is a plain browser
// script, and importing types would turn it into a module, which the page can't load as is.

// ---------- settings ----------
type StartupMode = 'ask' | 'download' | 'links';

interface Settings {
  mode: StartupMode;
  downloadDir: string;
  concurrency: number; // 1-8 parts downloading at once
  resolveConcurrency: number; // 1-4 hoster pages open at once
  subfolderPerGame: boolean;
  closeToTray: boolean; // the close button hides the window to the tray
  trayHintShown: boolean; // the "still running in the tray" notice was shown once
  preventSleep: boolean; // keep the computer awake while downloads run or wait for the schedule
  scheduleEnabled: boolean;
  scheduleStart: string; // "HH:MM", the computer's local time
  scheduleEnd: string; // "HH:MM"
  scheduleDays: number[]; // 0 = Sunday ... 6 = Saturday
}

/** A change to the settings. Numbers may arrive as text, straight from the form's inputs. */
type SettingsPatch = Partial<Omit<Settings, 'concurrency' | 'resolveConcurrency'>> & {
  concurrency?: number | string;
  resolveConcurrency?: number | string;
};

// ---------- repack pages ----------
interface RepackFile {
  name: string;
  pageUrl: string; // the hoster's file page
  group: string; // "main", or an optional group such as "fg-selective-videos-hd"
  optional: boolean;
  size?: number; // estimated bytes from the hoster page, sent along when the file is queued
}

interface ScrapeResult {
  title: string;
  sourceUrl: string | null; // null for pasted links
  files: RepackFile[];
}

/** A file's size as its hoster page shows it; null when it could not be read. */
interface SizeProgress {
  pageUrl: string;
  bytes: number | null;
}

// ---------- "links only" mode ----------
interface LinkState {
  state: 'queued' | 'resolving' | 'done' | 'error';
  dl?: string; // the direct link, once found
  error?: string;
}

interface LinkProgress extends LinkState {
  pageUrl: string;
}

interface ResolveOutcome {
  results: Record<string, { dl?: string; error?: string }>;
  cancelled: boolean;
}

// ---------- download queue ----------
type TaskStatus = 'queued' | 'resolving' | 'downloading' | 'paused' | 'done' | 'error';
type TaskAction = 'pause' | 'resume' | 'retry' | 'cancel' | 'remove';
type BulkAction = 'pauseAll' | 'resumeAll' | 'clearDone';

interface Task {
  id: string;
  name: string;
  group: string;
  title: string;
  pageUrl: string;
  dlUrl: string | null; // direct link; null until resolved, or after it expired
  savePath: string;
  status: TaskStatus;
  received: number; // bytes
  total: number; // bytes; 0 until the download starts
  expected?: number; // bytes the hoster page shows (estimated); counts until `total` is known
  speed: number; // bytes per second
  attempts: number;
  error: string | null;
  addedAt: number;
  retryAt?: number; // queued for a retry, not before this time (ms)
}

interface AddDownloadsRequest {
  title: string;
  files: RepackFile[];
}

interface AddDownloadsResult {
  added: number;
  dir: string;
}

// ---------- disk space ----------
interface DiskSpace {
  free: number | null; // bytes free on the drive of the download folder; null if unknown
  queued: number; // bytes the unfinished downloads on that drive still have to write
}

// ---------- schedule ----------
interface ScheduleState {
  enabled: boolean;
  open: boolean; // inside the download window right now
  override: boolean; // "Download now" was pressed
  start: string;
  end: string;
  days: number[];
  nextChange: number | null; // when the window next opens or closes (ms), null if never
}

// ---------- updates ----------
type UpdateStatus = 'dev' | 'idle' | 'checking' | 'latest' | 'downloading' | 'ready' | 'available' | 'error';

interface UpdateState {
  status: UpdateStatus;
  current: string;
  latest: string | null;
  percent: number;
  error: string | null;
}

// ---------- messages ----------
type ToastKind = 'ok' | 'warn' | 'err' | 'info';

interface ToastMessage {
  kind: ToastKind;
  text: string;
}

/** Request/response channels (ipcRenderer.invoke -> ipcMain.handle): [arguments, result]. */
interface IpcInvoke {
  'settings:get': [[], Settings];
  'settings:save': [[patch: SettingsPatch], Settings];
  'schedule:get': [[], ScheduleState];
  'schedule:override': [[on: boolean], ScheduleState];
  'dialog:chooseDir': [[], string | null];
  'page:scrape': [[input: string], ScrapeResult];
  'page:sizes': [[pageUrls: string[]], Record<string, number | null>];
  'links:resolve': [[pageUrls: string[]], ResolveOutcome];
  'links:cancel': [[], void];
  'links:save': [[req: { text: string; title?: string }], string | null];
  'clipboard:write': [[text: string], void];
  'downloads:list': [[], Task[]];
  'downloads:add': [[req: AddDownloadsRequest], AddDownloadsResult];
  'downloads:sizes': [[sizes: Record<string, number>], void];
  'disk:space': [[dir: string], DiskSpace];
  'downloads:action': [[req: { id: string; action: TaskAction }], void];
  'downloads:bulk': [[action: BulkAction], void];
  'shell:openPath': [[path: string], string];
  'shell:showItem': [[path: string], void];
  'shell:openDebug': [[], string];
  'shell:openExternal': [[url: string], void];
  'update:get': [[], UpdateState];
  'update:check': [[], UpdateState];
  'update:install': [[], void];
  'update:openPage': [[], void];
}

/** Events from the main process to the window (webContents.send). */
interface IpcEvents {
  'downloads:update': Task[];
  'links:progress': LinkProgress;
  'sizes:progress': SizeProgress;
  toast: ToastMessage;
  'update:state': UpdateState;
  'schedule:update': ScheduleState;
}

type InvokeChannel = keyof IpcInvoke;
type EventChannel = keyof IpcEvents;
type Invoke<K extends InvokeChannel> = (...args: IpcInvoke[K][0]) => Promise<IpcInvoke[K][1]>;
type Listen<K extends EventChannel> = (cb: (payload: IpcEvents[K]) => void) => () => void;

/** What the preload script exposes to the window as `window.api`. */
interface Api {
  platform: string;
  getSettings: Invoke<'settings:get'>;
  saveSettings: Invoke<'settings:save'>;
  chooseDir: Invoke<'dialog:chooseDir'>;
  scrape: Invoke<'page:scrape'>;
  getSizes: Invoke<'page:sizes'>;
  onSizeProgress: Listen<'sizes:progress'>;
  resolveLinks: Invoke<'links:resolve'>;
  cancelLinks: Invoke<'links:cancel'>;
  saveLinks: Invoke<'links:save'>;
  copy: Invoke<'clipboard:write'>;
  listDownloads: Invoke<'downloads:list'>;
  addDownloads: Invoke<'downloads:add'>;
  setDownloadSizes: Invoke<'downloads:sizes'>;
  diskSpace: Invoke<'disk:space'>;
  downloadAction: (id: string, action: TaskAction) => Promise<void>;
  bulk: Invoke<'downloads:bulk'>;
  openPath: Invoke<'shell:openPath'>;
  showItem: Invoke<'shell:showItem'>;
  openExternal: Invoke<'shell:openExternal'>;
  openDebug: Invoke<'shell:openDebug'>;
  onDownloads: Listen<'downloads:update'>;
  onLinkProgress: Listen<'links:progress'>;
  onToast: Listen<'toast'>;
  getUpdateState: Invoke<'update:get'>;
  checkForUpdates: Invoke<'update:check'>;
  installUpdate: Invoke<'update:install'>;
  openReleasePage: Invoke<'update:openPage'>;
  onUpdateState: Listen<'update:state'>;
  getSchedule: Invoke<'schedule:get'>;
  setScheduleOverride: Invoke<'schedule:override'>;
  onSchedule: Listen<'schedule:update'>;
}
