// The app's interface: a plain browser script (no imports), compiled to out/renderer/app.js.
// `api` is the bridge from src/preload.ts; the shared types come from src/shared/types.d.ts.

/** The element for a selector; the page always has it, so a missing one is a bug worth a loud error. */
function $<T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document): T {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`Missing element: ${sel}`);
  return el;
}

type Mode = 'download' | 'links';
type View = 'files' | 'downloads';

const state: {
  mode: Mode;
  settings: Settings | null; // loaded at startup
  page: ScrapeResult | null;
  selected: Set<string>; // pageUrls
  linkStates: Record<string, LinkState>; // pageUrl -> lookup state
  sizes: Record<string, number | null>; // pageUrl -> bytes read from the hoster page (null: unknown)
  sizeRef: Record<string, string>; // pageUrl -> the pageUrl whose size it is counted at
  disk: DiskSpace | null; // free space where downloads are saved
  collapsed: Set<string>; // groups
  tasks: Task[];
  resolveJob: string[] | null; // pageUrls of the running "get direct links" job
  view: View;
  schedule: ScheduleState; // from the main process
} = {
  mode: 'download',
  settings: null,
  page: null,
  selected: new Set(),
  linkStates: {},
  sizes: {},
  sizeRef: {},
  disk: null,
  collapsed: new Set(),
  tasks: [],
  resolveJob: null,
  view: 'files',
  schedule: { enabled: false, open: true, override: false, start: '00:00', end: '07:00', days: [], nextChange: null },
};

// ---------- icons (stroke icons, 24px grid) ----------
const ICONS: Record<string, string> = {
  zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  // app mark: bolt dropping into a download tray (same artwork as the app icon)
  logo: '<polygon points="12.65,1.5 6.15,9.3 12,9.3 11.35,14.5 17.85,6.7 12,6.7" fill="currentColor" stroke-width="0.6"/><path d="M3.5 14.5v3.5a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-3.5" stroke-width="2.3"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  sliders: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
  search: '<circle cx="11" cy="11" r="7.5"/><line x1="21" y1="21" x2="16.5" y2="16.5"/>',
  folder: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
  play: '<polygon points="6 4 20 12 6 20 6 4"/>',
  retry: '<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>',
  x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  checkCircle: '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>',
  chevron: '<polyline points="9 18 15 12 9 6"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>',
  archive: '<polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5" rx="1"/><line x1="10" y1="12" x2="14" y2="12"/>',
  package: '<path d="M16.5 9.4l-9-5.19"/><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>',
  layers: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
  alert: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>',
  info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
  wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  activity: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
  gauge: '<path d="M12 14l4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
  drive: '<line x1="22" y1="12" x2="2" y2="12"/><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/><line x1="6" y1="16" x2="6.01" y2="16"/><line x1="10" y1="16" x2="10.01" y2="16"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  arrowUp: '<circle cx="12" cy="12" r="10"/><polyline points="16 12 12 8 8 12"/><line x1="12" y1="16" x2="12" y2="8"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
  external: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>',
  inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
};

function icon(name: string): string {
  return `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}

function hydrateIcons(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('i[data-icon]:not([data-done])').forEach((el) => {
    el.innerHTML = icon(el.dataset.icon || '');
    el.dataset.done = '1';
  });
}

// ---------- helpers ----------
const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

function bytes(n: number): string {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i >= 2 ? 1 : 0)} ${u[i]}`;
}

function eta(sec: number): string {
  if (!isFinite(sec) || sec <= 0) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return h ? `${h}h ${m}m` : m ? `${m}m ${s}s` : `${s}s`;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function partOf(name: string): string {
  const m = /\.part0*(\d+)\.rar$/i.exec(name);
  return m ? `P${m[1]}` : '';
}

function cleanErr(err: unknown): string {
  return String(err instanceof Error ? err.message : err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

// ---------- toasts ----------
const TOAST_ICON: Record<ToastKind, string> = { ok: 'checkCircle', warn: 'alert', err: 'alert', info: 'info' };
function toast(text: string, kind: ToastKind = 'info', ms = 5000): void {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = `<span class="toast-icon">${icon(TOAST_ICON[kind] || 'info')}</span>
    <span class="toast-text"></span>
    <button class="toast-close" aria-label="Dismiss">${icon('x')}</button>
    <span class="toast-timer"></span>`;
  $('.toast-text', el).textContent = text;
  $('.toast-timer', el).style.animationDuration = ms + 'ms';
  const close = () => {
    if (el.classList.contains('out')) return;
    el.classList.add('out');
    setTimeout(() => el.remove(), 250);
  };
  $('.toast-close', el).addEventListener('click', close);
  $('.toast-timer', el).addEventListener('animationend', close);
  $('#toasts').prepend(el);
  const all = $('#toasts').children;
  if (all.length > 4) all[all.length - 1]?.remove();
}

// ---------- groups ----------
function groupLabel(group: string): string {
  if (group === 'main') return 'Required files';
  return group
    .replace(/^fg-(selective|optional)-/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .replace(/\b(Hd|Sd|Uhd|4k)\b/g, (w) => w.toUpperCase());
}

function groups(): [string, RepackFile[]][] {
  const map = new Map<string, RepackFile[]>();
  for (const f of state.page?.files || []) {
    const list = map.get(f.group) ?? [];
    list.push(f);
    map.set(f.group, list);
  }
  return [...map.entries()];
}

function selectedFiles(): RepackFile[] {
  return (state.page?.files || []).filter((f) => state.selected.has(f.pageUrl));
}

// ---------- download size ----------
// Repacks are cut into parts of one size; only the last part of a set is smaller. So only the
// first and the last part of each set (the required files, and each optional set on its own) are
// looked up, and every part between them counts at the first part's size.
function planSizes(files: RepackFile[]): { ref: Record<string, string>; samples: string[] } {
  const sets = new Map<string, { part: number; file: RepackFile }[]>();
  for (const f of files) {
    const m = /^(.*)\.part0*(\d+)\.rar$/i.exec(f.name);
    const key = m ? `${f.group}\n${m[1].toLowerCase()}` : `\n${f.pageUrl}`; // a single file is a set of its own
    const list = sets.get(key) ?? [];
    list.push({ part: m ? Number(m[2]) : 0, file: f });
    sets.set(key, list);
  }
  const ref: Record<string, string> = {};
  const samples: string[] = [];
  for (const list of sets.values()) {
    list.sort((a, b) => a.part - b.part);
    const first = list[0].file.pageUrl;
    const last = list[list.length - 1].file.pageUrl;
    for (const { file } of list) ref[file.pageUrl] = file.pageUrl === last ? last : first;
    samples.push(first);
    if (last !== first) samples.push(last);
  }
  return { ref, samples };
}

interface SizeSum {
  bytes: number;
  unknown: number; // files whose size could not be read
  pending: number; // files still being looked up
}

/** A file's estimated size in bytes, if known. */
function estimateOf(f: RepackFile): number | undefined {
  const ref = state.sizeRef[f.pageUrl];
  const v = ref ? state.sizes[ref] : null;
  return typeof v === 'number' ? v : undefined;
}

function sizeOf(files: RepackFile[]): SizeSum {
  const sum: SizeSum = { bytes: 0, unknown: 0, pending: 0 };
  for (const f of files) {
    const ref = state.sizeRef[f.pageUrl];
    const v = ref ? state.sizes[ref] : null;
    if (typeof v === 'number') sum.bytes += v;
    else if (v === null) sum.unknown++;
    else sum.pending++;
  }
  return sum;
}

/** "~150.9 GB" when every size is known, '' otherwise. The hoster rounds sizes, hence the "~". */
function sizeLabel(s: SizeSum): string {
  return s.bytes && !s.pending && !s.unknown ? `~${bytes(s.bytes)}` : '';
}

const SIZE_HINT = 'Estimated from the hoster: every part is as big as the first one, except the last part.';

function sizeChip(files: RepackFile[]): string {
  if (!files.length) return '';
  const s = sizeOf(files);
  if (s.pending) return `<span class="chip size checking" title="${SIZE_HINT}">Checking size…</span>`;
  if (!s.bytes) return `<span class="chip size" title="The hoster pages did not show a size.">Size unknown</span>`;
  const extra = s.unknown ? ` + ${plural(s.unknown, 'file')} of unknown size` : '';
  return `<span class="chip size accent" title="${SIZE_HINT}">${icon('drive')}<b>~${bytes(s.bytes)}</b>${extra}</span>`;
}

let sizeJob = 0;
async function lookUpSizes(page: ScrapeResult): Promise<void> {
  const job = ++sizeJob;
  const { ref, samples } = planSizes(page.files); // required files first: they come first in the list
  state.sizes = {};
  state.sizeRef = ref;
  try {
    const results = await api.getSizes(samples);
    if (job !== sizeJob) return;
    // Anything the progress events missed (the job ended early) counts as unknown.
    for (const u of samples) state.sizes[u] = results[u] ?? null;
  } catch {
    if (job !== sizeJob) return;
    for (const u of samples) if (!(u in state.sizes)) state.sizes[u] = null;
  }
  renderFiles();
}

api.onSizeProgress((p) => {
  if (!(p.pageUrl in state.sizeRef)) return; // from an earlier page
  state.sizes[p.pageUrl] = p.bytes;
  renderFiles();
  // Files queued before their size was known: hand the size to the download queue.
  if (p.bytes === null) return;
  const queued = new Set(state.tasks.map((t) => t.pageUrl));
  const late: Record<string, number> = {};
  for (const [url, ref] of Object.entries(state.sizeRef)) if (ref === p.pageUrl && queued.has(url)) late[url] = p.bytes;
  if (Object.keys(late).length) void api.setDownloadSizes(late);
});

// ---------- free disk space ----------
async function refreshDisk(): Promise<void> {
  try {
    state.disk = await api.diskSpace(state.settings?.downloadDir || '');
  } catch {
    state.disk = null;
  }
  renderSpace();
}

/** What the selection still has to download: files already in the queue are counted there. */
function spaceNeeded(): SizeSum {
  const queued = new Set(state.tasks.map((t) => t.pageUrl));
  return sizeOf(selectedFiles().filter((f) => !queued.has(f.pageUrl)));
}

/** The shortfall in bytes (0 when it fits or the sizes are not known). */
function spaceShort(): number {
  const d = state.disk;
  if (!d || d.free === null) return 0;
  return Math.max(0, spaceNeeded().bytes - (d.free - d.queued));
}

function renderSpace(): void {
  const d = state.disk;
  const short = state.mode === 'download' ? spaceShort() : 0;
  const free = $('#folderFree');
  setText(free, d && d.free !== null ? ` · ${bytes(d.free)} free` : '');
  free.classList.toggle('low', short > 0);
  $('#spaceWarn').hidden = !short;
  if (!short || !d || d.free === null) return;
  const need = spaceNeeded();
  const atLeast = need.unknown || need.pending ? 'at least ' : '';
  const queue = d.queued ? `, and the downloads already in the queue still need ${bytes(d.queued)} of it` : '';
  setText(
    $('#spaceWarnText'),
    `Not enough free space. The selected files need ${atLeast}~${bytes(need.bytes)}, but this drive has ${bytes(d.free)} free${queue}. ` +
      `Free up ${bytes(short)} or choose another folder.`
  );
}

// Downloads (here or in other apps) use up the drive: check again now and then while the list is open.
setInterval(() => {
  if (state.page && state.view === 'files' && !document.hidden) void refreshDisk();
}, 15000);

// ---------- mode ----------
function setMode(mode: Mode): void {
  state.mode = mode;
  $('#modeSwitch').dataset.mode = mode;
  document.querySelectorAll<HTMLElement>('.segmented button').forEach((b) => {
    const on = b.dataset.mode === mode;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
  });
  $('#downloadActions').hidden = mode !== 'download';
  $('#linkActions').hidden = mode !== 'links';
  updateLinksText();
  renderDownloads();
  renderFiles();
}

document.querySelectorAll<HTMLElement>('[data-choose]').forEach((btn) =>
  btn.addEventListener('click', async () => {
    const mode = btn.dataset.choose as Mode;
    if ($<HTMLInputElement>('#rememberMode').checked) state.settings = await api.saveSettings({ mode });
    $('#modeModal').hidden = true;
    setMode(mode);
    $<HTMLTextAreaElement>('#source').focus();
  })
);
document.querySelectorAll<HTMLElement>('.segmented button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode as Mode)));

// ---------- view tabs ----------
const ACTIVE: TaskStatus[] = ['downloading', 'resolving'];

// A part's size is only known once its download starts. Repack parts are cut to the same size,
// so parts that haven't started yet are counted at the average size of the known ones.
// A part's size is exact once its download starts. Before that it counts at the size its hoster
// page shows, or failing that at the average of the parts whose size is known.
function overallProgress(tasks: Task[]) {
  const known = tasks.map((t) => t.total || t.expected || 0).filter((n) => n > 0);
  const avg = known.length ? known.reduce((a, n) => a + n, 0) / known.length : 0;
  const sizeOf = (t: Task) => t.total || t.expected || Math.max(avg, t.received || 0);
  const done = tasks.filter((t) => t.status === 'done').length;
  const got = tasks.reduce((a, t) => a + (t.received || 0), 0);
  const tot = tasks.reduce((a, t) => a + sizeOf(t), 0);
  const remaining = tasks.reduce((a, t) => a + (t.status === 'done' ? 0 : Math.max(0, sizeOf(t) - (t.received || 0))), 0);
  const estimated = tasks.some((t) => !t.total);
  const guessed = tasks.some((t) => !t.total && !t.expected); // no hoster size either: an average
  const pct = tasks.length && done === tasks.length ? 100 : tot ? Math.min(100, (got / tot) * 100) : 0;
  return { done, got, tot, remaining, estimated, guessed, sizeKnown: avg > 0, pct };
}

function renderTabs(): void {
  const tasks = state.tasks;
  // The Downloads tab only matters in download mode, or once something is in the queue.
  const showTabs = state.mode === 'download' || tasks.length > 0;
  if (!showTabs) state.view = 'files';
  const view = state.view;

  $('#viewTabs').hidden = !showTabs;
  // Give the lists the room once there's something to show.
  $('#hero').classList.toggle('compact', !!state.page || tasks.length > 0);
  document.querySelectorAll<HTMLElement>('#viewTabs .tab').forEach((b) => {
    const on = b.dataset.view === view;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
  });
  $('#filesCard').hidden = view !== 'files' || !state.page;
  $('#filesEmpty').hidden = view !== 'files' || !!state.page || !showTabs;
  $('#downloadsCard').hidden = view !== 'downloads';

  setText($('#tabFilesBadge'), state.page ? String(state.page.files.length) : '');

  const badge = $('#tabDlBadge');
  let text = '';
  let kind = '';
  if (tasks.some((t) => ACTIVE.includes(t.status))) {
    text = `${Math.floor(overallProgress(tasks).pct)}%`;
    kind = 'live';
  } else if (tasks.length) {
    text = String(tasks.length);
    if (tasks.some((t) => t.status === 'error')) kind = 'err';
    else if (tasks.every((t) => t.status === 'done')) kind = 'ok';
  }
  setText(badge, text);
  const cls = `tab-badge ${kind}`.trim();
  if (badge.className !== cls) badge.className = cls;
}

function setView(view: View): void {
  if (state.view === view) return renderTabs();
  state.view = view;
  renderTabs();
  if (view === 'files' && state.page) void refreshDisk();
}

document.querySelectorAll<HTMLElement>('#viewTabs .tab').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view as View)));

// ---------- search ----------
function autosize(): void {
  const ta = $<HTMLTextAreaElement>('#source');
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, 160) + 'px';
}
$<HTMLTextAreaElement>('#source').addEventListener('input', autosize);

async function fetchPage(): Promise<void> {
  const input = $<HTMLTextAreaElement>('#source').value.trim();
  $('#fetchError').hidden = true;
  if (!input) {
    $<HTMLTextAreaElement>('#source').focus();
    return;
  }
  const btn = $('#fetchBtn');
  btn.classList.add('loading');
  setText($('.label', btn), 'Searching…');
  try {
    const page = await api.scrape(input);
    state.page = page;
    state.linkStates = {};
    state.selected = new Set(page.files.filter((f) => !f.optional).map((f) => f.pageUrl));
    state.collapsed = new Set(groups().filter(([g]) => g !== 'main').map(([g]) => g));
    $<HTMLTextAreaElement>('#linksText').value = '';
    $('#linkOutput').hidden = true;
    renderFiles();
    $('#filesScroll').scrollTop = 0;
    setView('files');
    void lookUpSizes(page);
    void refreshDisk();
  } catch (err) {
    $('#fetchErrorText').textContent = cleanErr(err);
    $('#fetchError').hidden = false;
  } finally {
    btn.classList.remove('loading');
    setText($('.label', btn), 'Find files');
  }
}

$('#fetchBtn').addEventListener('click', fetchPage);
$<HTMLTextAreaElement>('#source').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    fetchPage();
  }
});

// ---------- file list ----------
function linkPill(ls: LinkState | undefined): string {
  if (state.mode !== 'links' || !ls) return '';
  if (ls.state === 'queued') return '<span class="pill">Queued</span>';
  if (ls.state === 'resolving') return '<span class="pill warn live">Looking up</span>';
  if (ls.state === 'done') return '<span class="pill ok">Link ready</span>';
  if (ls.state === 'error') return `<span class="pill err" title="${esc(ls.error)}">Failed</span>`;
  return '';
}

function renderFiles(): void {
  const page = state.page;
  if (!page) return;
  $('#gameTitle').textContent = page.title;
  const files = page.files;
  const sel = state.selected.size;
  const opt = files.filter((f) => f.optional).length;
  $('#filesSummary').innerHTML =
    `<span class="chip"><b>${files.length}</b> files</span>` +
    `<span class="chip"><b>${files.length - opt}</b> required</span>` +
    (opt ? `<span class="chip"><b>${opt}</b> optional</span>` : '') +
    `<span class="chip accent"><b>${sel}</b> selected</span>` +
    sizeChip(selectedFiles());

  $('#groups').innerHTML = groups()
    .map(([group, list]) => {
      const n = list.filter((f) => state.selected.has(f.pageUrl)).length;
      const isMain = group === 'main';
      const gs = sizeOf(list);
      const groupSize = sizeLabel(gs) || (gs.pending ? '…' : gs.bytes ? `~${bytes(gs.bytes)}+` : '');
      const rows = list
        .map((f) => {
          const on = state.selected.has(f.pageUrl);
          return `<label class="file ${on ? 'on' : ''}">
            <input type="checkbox" data-file="${esc(f.pageUrl)}" ${on ? 'checked' : ''} />
            <span class="fname" title="${esc(f.name)}">${esc(f.name)}</span>
            ${linkPill(state.linkStates[f.pageUrl])}
            ${partOf(f.name) ? `<span class="part">${partOf(f.name)}</span>` : ''}
          </label>`;
        })
        .join('');
      return `<div class="group ${isMain ? '' : 'opt'} ${state.collapsed.has(group) ? 'collapsed' : ''}">
        <div class="group-head" data-toggle="${esc(group)}">
          <input type="checkbox" data-group="${esc(group)}" ${n === list.length ? 'checked' : ''} aria-label="Select all in ${esc(groupLabel(group))}" />
          <span class="group-icon">${icon(isMain ? 'package' : 'layers')}</span>
          <span class="group-name">${esc(groupLabel(group))}</span>
          <span class="tag ${isMain ? 'req' : ''}">${isMain ? 'Required' : 'Optional'}</span>
          ${groupSize ? `<span class="group-size" title="${SIZE_HINT}">${groupSize}</span>` : ''}
          <span class="group-count"><b>${n}</b> / ${list.length}</span>
          <span class="chev">${icon('chevron')}</span>
        </div>
        <div class="group-body">${rows}</div>
      </div>`;
    })
    .join('');

  document.querySelectorAll<HTMLInputElement>('[data-group]').forEach((cb) => {
    const list = files.filter((f) => f.group === cb.dataset.group);
    const n = list.filter((f) => state.selected.has(f.pageUrl)).length;
    cb.indeterminate = n > 0 && n < list.length;
  });

  // LRM marks keep the path's slashes in place while the box trims long paths from the start.
  $('#folderPath').textContent = `\u200E${state.settings?.downloadDir || ''}\u200E`;
  $('#folderPath').title = state.settings?.downloadDir || '';
  const total = sizeLabel(sizeOf(selectedFiles()));
  setText($('#startDownload .label'), sel ? `Download ${plural(sel, 'file')}${total ? ` · ${total}` : ''}` : 'Download');
  renderSpace();
  $<HTMLButtonElement>('#startDownload').disabled = !sel;
  $<HTMLButtonElement>('#resolveLinks').disabled = !sel || !$('#cancelResolve').hidden;
  $<HTMLButtonElement>('#copyPageLinks').disabled = !sel;
}

$('#groups').addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  const head = target.closest<HTMLElement>('[data-toggle]');
  if (head && target.tagName !== 'INPUT') {
    const g = head.dataset.toggle || '';
    state.collapsed.has(g) ? state.collapsed.delete(g) : state.collapsed.add(g);
    renderFiles();
  }
});
$('#groups').addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement;
  const file = t.dataset.file;
  if (file) {
    t.checked ? state.selected.add(file) : state.selected.delete(file);
  } else if (t.dataset.group && state.page) {
    for (const f of state.page.files) {
      if (f.group !== t.dataset.group) continue;
      t.checked ? state.selected.add(f.pageUrl) : state.selected.delete(f.pageUrl);
    }
  }
  renderFiles();
});
$('#selectAll').addEventListener('click', () => {
  if (!state.page) return;
  state.selected = new Set(state.page.files.map((f) => f.pageUrl));
  state.collapsed.clear();
  renderFiles();
});
$('#selectMain').addEventListener('click', () => {
  if (!state.page) return;
  state.selected = new Set(state.page.files.filter((f) => !f.optional).map((f) => f.pageUrl));
  renderFiles();
});

// ---------- download mode ----------
$('#changeFolder').addEventListener('click', async () => {
  const dir = await api.chooseDir();
  if (dir) {
    state.settings = await api.saveSettings({ downloadDir: dir });
    renderFiles();
    void refreshDisk();
  }
});

$<HTMLButtonElement>('#startDownload').addEventListener('click', async () => {
  const files = selectedFiles().map((f) => ({ ...f, size: estimateOf(f) }));
  if (!files.length || !state.page) return;
  const short = spaceShort();
  if (short && !confirm(`There is not enough free space for these files (${bytes(short)} short).\n\nDownload anyway?`)) return;
  const { added, dir } = await api.addDownloads({ title: state.page.sourceUrl ? state.page.title : '', files });
  void refreshDisk();
  const later = scheduleHeld() ? ` They start at ${fmtTime(state.schedule.start)}.` : '';
  toast(added ? `Added ${plural(added, 'download')} to the queue. Saving to ${dir}.${later}` : 'Those files are already in the queue.', added ? 'ok' : 'info', later ? 8000 : 5000);
  setView('downloads');
});

const STATUS: Record<TaskStatus, [label: string, cls: string]> = {
  downloading: ['Downloading', 'info live'],
  resolving: ['Getting link', 'warn live'],
  queued: ['Waiting', ''],
  paused: ['Paused', ''],
  done: ['Completed', 'ok'],
  error: ['Failed', 'err'],
};
const STATUS_ICON: Record<TaskStatus, string> = { downloading: 'download', resolving: 'link', queued: 'clock', paused: 'pause', done: 'check', error: 'alert' };

function actionsFor(t: Task): string {
  const b: [act: string, icon: string, label: string, cls?: string][] = [];
  if (['downloading', 'resolving', 'queued'].includes(t.status)) b.push(['pause', 'pause', 'Pause']);
  if (t.status === 'paused') b.push(['resume', 'play', 'Resume']);
  if (t.status === 'error') b.push(['retry', 'retry', 'Retry']);
  b.push(['show', 'folder', 'Show in folder']);
  if (t.status !== 'done') b.push(['cancel', 'trash', 'Cancel and delete partial file', 'danger']);
  else b.push(['remove', 'x', 'Remove from list']);
  return b
    .map(([act, ic, label, cls]) => `<button class="icon-btn ${cls || ''}" data-act="${act}" data-id="${t.id}" title="${label}" aria-label="${label}">${icon(ic)}</button>`)
    .join('');
}

/** A download row, with its parts looked up once so live updates are cheap. */
interface RowParts {
  icon: HTMLElement;
  name: HTMLElement;
  pill: HTMLElement;
  part: HTMLElement;
  bar: HTMLElement;
  size: HTMLElement;
  speed: HTMLElement;
  eta: HTMLElement;
  pct: HTMLElement;
  err: HTMLElement;
  actions: HTMLElement;
}
interface Row extends HTMLDivElement {
  _: RowParts;
  _status: string | null; // what the pill, icon and buttons were last drawn for
}

const rowCache = new Map<string, Row>(); // task id -> element

function buildRow(t: Task): Row {
  const el = document.createElement('div') as Row;
  el.className = 'dl';
  el.innerHTML = `
    <div class="dl-icon"></div>
    <div class="dl-main">
      <div class="dl-top">
        <span class="dl-name"></span><span class="part"></span><span class="pill"></span>
        <span class="dl-meta"><span class="m-size"></span><span class="m-speed"></span><span class="m-eta"></span><span class="m-pct"></span></span>
      </div>
      <div class="bar"><i></i></div>
      <div class="dl-err"></div>
    </div>
    <div class="dl-actions"></div>`;
  el._ = {
    icon: $('.dl-icon', el),
    name: $('.dl-name', el),
    pill: $('.pill', el),
    part: $('.part', el),
    bar: $('.bar > i', el),
    size: $('.m-size', el),
    speed: $('.m-speed', el),
    eta: $('.m-eta', el),
    pct: $('.m-pct', el),
    err: $('.dl-err', el),
    actions: $('.dl-actions', el),
  };
  el._status = null;
  el._.name.textContent = t.name;
  el._.name.title = t.savePath;
  el._.part.textContent = partOf(t.name);
  return el;
}

function updateRow(el: Row, t: Task): void {
  const r = el._;
  const held = t.status === 'queued' && scheduleHeld();
  const key = held ? 'scheduled' : t.status;
  if (el._status !== key) {
    el._status = key;
    el.dataset.status = t.status;
    r.icon.innerHTML = icon(held ? 'moon' : STATUS_ICON[t.status]);
    const [label, cls] = held ? ['Scheduled', 'sched'] : STATUS[t.status];
    r.pill.className = `pill ${cls}`;
    r.pill.textContent = label;
    r.actions.innerHTML = actionsFor(t);
  }
  const pct = t.total ? Math.min(100, (t.received / t.total) * 100) : t.status === 'done' ? 100 : 0;
  r.bar.style.width = pct.toFixed(2) + '%';

  const sizeText = t.total
    ? `${bytes(t.received)} of ${bytes(t.total)}`
    : t.expected
      ? t.received ? `${bytes(t.received)} of ~${bytes(t.expected)}` : `~${bytes(t.expected)}`
      : t.received ? bytes(t.received) : '';
  let speed = '';
  let left = '';
  if (t.status === 'downloading') {
    speed = `${bytes(t.speed)}/s`;
    left = t.total && t.speed ? `${eta((t.total - t.received) / t.speed)} left` : '';
  } else if (held) {
    left = `at ${fmtTime(state.schedule.start)}`;
  } else if (t.status === 'queued' && t.error) {
    left = `Retry ${t.attempts + 1} of 5`;
  }
  setText(r.size, t.status === 'done' ? bytes(t.total) : sizeText);
  setText(r.speed, speed);
  setText(r.eta, left);
  setText(r.pct, t.total || t.status === 'done' ? `${Math.floor(pct)}%` : '');
  setText(r.err, t.error && t.status !== 'done' ? t.error : '');
}

function renderDownloads(): void {
  const tasks = state.tasks;
  const list = $('#downloads');
  renderTabs();
  renderScheduleBar();
  $('#dlStats').hidden = !tasks.length;

  if (!tasks.length) {
    rowCache.clear();
    list.innerHTML = `<div class="empty">
      <span class="empty-art">${icon('inbox')}</span>
      <strong>No downloads yet</strong>
      <span>Find a repack above, pick the parts you want, and press Download.</span>
    </div>`;
    return;
  }
  const emptyEl = list.querySelector('.empty');
  if (emptyEl) emptyEl.remove();

  // stats
  const active = tasks.filter((t) => t.status === 'downloading');
  const speed = active.reduce((a, t) => a + (t.speed || 0), 0);
  const { done, got, tot, remaining, estimated, guessed, sizeKnown, pct: overall } = overallProgress(tasks);
  const approx = estimated ? '~' : '';
  setText($('#statSpeed'), `${bytes(speed)}/s`);
  setText($('#statSize'), sizeKnown ? `${bytes(got)} / ${approx}${bytes(tot)}` : bytes(got));
  setText($('#statEta'), done === tasks.length ? 'Done' : speed && remaining && sizeKnown ? `${approx}${eta(remaining / speed)}` : '–');
  const why = !estimated
    ? ''
    : guessed
      ? 'Estimated: parts that have not started yet count at the size their hoster page shows, or at the average part size.'
      : 'Estimated: parts that have not started yet count at the size their hoster page shows (rounded).';
  if ($('#statSize').title !== why) $('#statSize').title = $('#statEta').title = why;
  setText($('#statDone'), `${done} / ${tasks.length}`);
  $('#overallBar').style.width = overall.toFixed(2) + '%';
  setText($('#overallPct'), `${Math.floor(overall)}%`);

  // rows: keyed updates so buttons and hover states survive live refreshes
  const ids = new Set(tasks.map((t) => t.id));
  for (const [id, el] of rowCache) {
    if (!ids.has(id)) {
      el.remove();
      rowCache.delete(id);
    }
  }
  // Finished parts drop to the bottom so the ones still in progress stay in view.
  const ordered = [...tasks.filter((t) => t.status !== 'done'), ...tasks.filter((t) => t.status === 'done')];
  ordered.forEach((t, i) => {
    let el = rowCache.get(t.id);
    if (!el) {
      el = buildRow(t);
      rowCache.set(t.id, el);
    }
    updateRow(el, t);
    if (list.children[i] !== el) list.insertBefore(el, list.children[i] || null);
  });
}

$('#downloads').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
  if (!b) return;
  const t = state.tasks.find((x) => x.id === b.dataset.id);
  if (!t) return;
  const act = b.dataset.act as TaskAction | 'show';
  if (act === 'show') return void api.showItem(t.savePath);
  if (act === 'cancel' && !confirm(`Cancel "${t.name}" and delete the partial file?`)) return;
  void api.downloadAction(t.id, act);
});
$('#resumeAll').addEventListener('click', () => api.bulk('resumeAll'));
$('#pauseAll').addEventListener('click', () => api.bulk('pauseAll'));
$('#clearDone').addEventListener('click', () => api.bulk('clearDone'));
$('#openFolder').addEventListener('click', () => {
  const last = state.tasks[state.tasks.length - 1];
  const dir = last ? last.savePath.replace(/[\\/][^\\/]*$/, '') : state.settings?.downloadDir;
  if (dir) void api.openPath(dir);
});

api.onDownloads((tasks) => {
  state.tasks = tasks;
  renderDownloads();
});

// ---------- links mode ----------
function readyLinks(): string[] {
  return selectedFiles()
    .map((f) => state.linkStates[f.pageUrl]?.dl)
    .filter((dl): dl is string => !!dl);
}

function updateLinksText(): void {
  const lines = readyLinks();
  const text = lines.join('\n');
  $<HTMLTextAreaElement>('#linksText').value = text;
  $<HTMLTextAreaElement>('#modalLinksText').value = text;
  setText($('#linksCount'), String(lines.length));
  setText($('#viewLinksCount'), String(lines.length));
  setText($('#linksModalCount'), plural(lines.length, 'link'));
  const show = state.mode === 'links' && lines.length > 0;
  $('#linkOutput').hidden = !show;
  $('#viewLinks').hidden = !show || !!state.resolveJob;
}

function updateResolveProgress(): void {
  const job = state.resolveJob;
  $('#resolveProgress').hidden = !job;
  $('#linkHint').hidden = !!job;
  if (!job) return;
  const finished = job.filter((u) => {
    const ls = state.linkStates[u]?.state;
    return ls === 'done' || ls === 'error';
  }).length;
  const working = job.some((u) => state.linkStates[u]?.state === 'resolving');
  setText($('#resolveText'), working || finished < job.length ? 'Getting direct links…' : 'Finishing…');
  setText($('#resolveCount'), `${finished} of ${job.length}`);
  $('#resolveBar').style.width = ((finished / job.length) * 100).toFixed(1) + '%';
}

function openLinksModal(failed: number): void {
  updateLinksText();
  const n = readyLinks().length;
  setText($('#linksTitle'), n === 1 ? 'Your link is ready' : `${n} links are ready`);
  $('#linksFailed').hidden = !failed;
  setText($('#linksFailedText'), failed ? (failed === 1
      ? '1 file failed. Hover its "Failed" tag in the file list to see why. Press "Get direct links" again to retry it.'
      : `${failed} files failed. Hover a "Failed" tag in the file list to see why. Press "Get direct links" again to retry them.`) : '');
  const copy = $<HTMLButtonElement>('#modalCopyLinks');
  copy.classList.remove('copied');
  setText($('.label', copy), 'Copy all links');
  $('#linksModal').hidden = false;
  copy.focus();
}
function closeLinksModal() {
  $('#linksModal').hidden = true;
}

$<HTMLButtonElement>('#copyPageLinks').addEventListener('click', async () => {
  const files = selectedFiles();
  await api.copy(files.map((f) => f.pageUrl).join('\n'));
  toast(`Copied ${plural(files.length, 'page link')}. Paste them into JDownloader's LinkGrabber.`, 'ok');
});

$<HTMLButtonElement>('#resolveLinks').addEventListener('click', async () => {
  // Only look up files that don't already have a link (so "retry" only redoes the failed ones).
  const files = selectedFiles().filter((f) => !state.linkStates[f.pageUrl]?.dl);
  if (!files.length) return void openLinksModal(0);
  const btn = $<HTMLButtonElement>('#resolveLinks');
  btn.classList.add('loading');
  setText($('.label', btn), 'Getting links…');
  $('#cancelResolve').hidden = false;
  const job = files.map((f) => f.pageUrl);
  state.resolveJob = job;
  for (const f of files) state.linkStates[f.pageUrl] = { state: 'queued' };
  renderFiles();
  updateLinksText();
  updateResolveProgress();
  let outcome: ResolveOutcome | null = null;
  try {
    outcome = await api.resolveLinks(job);
  } catch (err) {
    toast(cleanErr(err), 'err');
  } finally {
    state.resolveJob = null;
    btn.classList.remove('loading');
    setText($('.label', btn), 'Get direct links');
    $('#cancelResolve').hidden = true;
    renderFiles();
    updateLinksText();
    updateResolveProgress();
  }
  if (!outcome) return;
  const failed = Object.values(outcome.results).filter((r) => r.error).length;
  if (readyLinks().length) {
    openLinksModal(failed);
    $('#linkOutput').classList.remove('flash');
    void $('#linkOutput').offsetWidth; // restart the highlight animation
    $('#linkOutput').classList.add('flash');
  } else if (outcome.cancelled) {
    toast('Stopped getting links.', 'warn');
  } else {
    toast(`Could not get any links (${plural(failed, 'file')} failed). Hover a "Failed" tag in the file list to see why.`, 'err', 9000);
  }
});
$('#cancelResolve').addEventListener('click', () => void api.cancelLinks());

api.onLinkProgress((p) => {
  state.linkStates[p.pageUrl] = p;
  renderFiles();
  updateLinksText();
  updateResolveProgress();
});

$('#viewLinks').addEventListener('click', () => openLinksModal(0));
$('#closeLinksX').addEventListener('click', closeLinksModal);
$('#linksModal').addEventListener('mousedown', (e) => {
  if (e.target === e.currentTarget) closeLinksModal();
});
let copiedTimer: number | undefined;
$<HTMLButtonElement>('#modalCopyLinks').addEventListener('click', async () => {
  const btn = $<HTMLButtonElement>('#modalCopyLinks');
  await api.copy($<HTMLTextAreaElement>('#modalLinksText').value);
  btn.classList.add('copied');
  $('i[data-icon]', btn).innerHTML = icon('check');
  setText($('.label', btn), 'Copied!');
  clearTimeout(copiedTimer);
  copiedTimer = setTimeout(() => {
    btn.classList.remove('copied');
    $('i[data-icon]', btn).innerHTML = icon('copy');
    setText($('.label', btn), 'Copy all links');
  }, 2000);
});
$('#modalSaveLinks').addEventListener('click', async () => {
  const p = await api.saveLinks({ text: $<HTMLTextAreaElement>('#modalLinksText').value, title: state.page?.title });
  if (p) toast(`Saved to ${p}`, 'ok');
});

$('#copyLinks').addEventListener('click', async () => {
  await api.copy($<HTMLTextAreaElement>('#linksText').value);
  toast('Direct links copied to the clipboard.', 'ok');
});
$('#saveLinks').addEventListener('click', async () => {
  const p = await api.saveLinks({ text: $<HTMLTextAreaElement>('#linksText').value, title: state.page?.title });
  if (p) toast(`Saved to ${p}`, 'ok');
});

// ---------- schedule ----------
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // chips start on Monday

function toMinutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

// "00:00" -> "12:00 AM" (or "00:00", following the computer's clock format)
function fmtTime(hhmm: string): string {
  const d = new Date(2000, 0, 1, 0, toMinutes(hhmm));
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function fmtDuration(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
}

function untilText(ts: number | null): string {
  if (!ts) return '';
  const min = Math.max(1, Math.round((ts - Date.now()) / 60000));
  if (min >= 48 * 60) return `in ${Math.round(min / 1440)} days`;
  return `in ${fmtDuration(min)}`;
}

function daysText(days: number[]): string {
  const set = new Set(days);
  if (set.size === 7) return 'every day';
  if (set.size === 5 && [1, 2, 3, 4, 5].every((d) => set.has(d))) return 'on weekdays';
  if (set.size === 2 && set.has(0) && set.has(6)) return 'on weekends';
  return 'on ' + WEEK_ORDER.filter((d) => set.has(d)).map((d) => DAY_NAMES[d]).join(', ');
}

function windowLength(start: string, end: string): number {
  const a = toMinutes(start);
  const b = toMinutes(end);
  return a === b ? 24 * 60 : (b - a + 24 * 60) % (24 * 60);
}

// True while queued parts are waiting for the download window.
function scheduleHeld(): boolean {
  const sc = state.schedule;
  return sc.enabled && !sc.open && !sc.override;
}

function renderScheduleBar(): void {
  const sc = state.schedule;
  const bar = $('#scheduleBar');
  bar.hidden = !sc.enabled;
  if (sc.enabled) {
    const range = `${fmtTime(sc.start)} – ${fmtTime(sc.end)}, ${daysText(sc.days)}`;
    const unfinished = state.tasks.some((t) => t.status !== 'done');
    let head: string;
    let sub: string;
    if (sc.open) {
      head = 'Download window is open';
      sub = sc.nextChange ? `Downloads stop at ${fmtTime(sc.end)}, ${untilText(sc.nextChange)}` : `Your schedule: ${range}`;
    } else if (sc.override) {
      head = 'Downloading outside your schedule';
      sub = `You pressed Download now. Your schedule takes over again at ${fmtTime(sc.start)}.`;
    } else {
      head = unfinished ? 'Waiting for your download window' : 'Downloads follow your schedule';
      sub = sc.nextChange ? `Next start ${fmtTime(sc.start)}, ${untilText(sc.nextChange)} · ${range}` : `Your schedule: ${range}`;
    }
    setText($('#scheduleHead'), head);
    setText($('#scheduleSub'), sub);
    bar.classList.toggle('open', sc.open);
    bar.classList.toggle('override', !sc.open && sc.override);
    const now = $<HTMLButtonElement>('#scheduleNow');
    now.hidden = sc.open;
    const label = sc.override ? 'Wait for schedule' : 'Download now';
    if ($('.label', now).textContent !== label) {
      $('.label', now).textContent = label;
      $('i[data-icon]', now).innerHTML = icon(sc.override ? 'moon' : 'play');
      now.title = sc.override ? 'Pause running downloads until the download window opens' : 'Start the queue now, without waiting for the schedule';
    }
  }

  const chip = $('#scheduleChip');
  chip.hidden = !sc.enabled;
  chip.classList.toggle('open', sc.enabled && (sc.open || sc.override));
  setText($('#scheduleChipText'), !sc.enabled ? '' : sc.open ? `Until ${fmtTime(sc.end)}` : sc.override ? 'Downloading now' : `Starts ${fmtTime(sc.start)}`);
  chip.title = sc.enabled ? `Download schedule: ${fmtTime(sc.start)} – ${fmtTime(sc.end)}, ${daysText(sc.days)}` : '';
}

let savingSettings = false; // a schedule edit isn't a window starting or ending

function applySchedule(sc: ScheduleState): void {
  const prev = state.schedule;
  state.schedule = sc;
  const unfinished = state.tasks.filter((t) => t.status !== 'done').length;
  if (prev.enabled && sc.enabled && unfinished && !savingSettings) {
    if (prev.open && !sc.open && !sc.override) toast(`Download window ended. Downloads continue at ${fmtTime(sc.start)}.`, 'info', 10000);
    if (!prev.open && sc.open) toast(`Download window started. Downloading until ${fmtTime(sc.end)}.`, 'ok', 8000);
  }
  // Labels like "Scheduled" depend on this, so redraw every row.
  rowCache.forEach((el) => (el._status = null));
  renderDownloads();
}

$<HTMLButtonElement>('#scheduleNow').addEventListener('click', async () => {
  applySchedule(await api.setScheduleOverride(!state.schedule.override));
});
$('#scheduleEdit').addEventListener('click', () => openSettings('schedule'));
$('#scheduleChip').addEventListener('click', () => openSettings('schedule'));
api.onSchedule(applySchedule);
setInterval(renderScheduleBar, 30000); // keep the "in 3 h 12 min" countdowns fresh

// ---------- settings ----------
type Pane = 'general' | 'downloads' | 'schedule' | 'about';
const PANES: Record<Pane, [title: string, desc: string]> = {
  general: ['General', 'How the app starts and where files go'],
  downloads: ['Downloads', 'Speed, parallel downloads and power'],
  schedule: ['Schedule', 'Download only at the times you choose'],
  about: ['About', 'Version, updates and help'],
};

function showPane(name: Pane): void {
  document.querySelectorAll<HTMLElement>('.nav-tab').forEach((b) => {
    const on = b.dataset.pane === name;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
  });
  document.querySelectorAll<HTMLElement>('.pane').forEach((p) => (p.hidden = p.dataset.pane !== name));
  setText($('#paneTitle'), PANES[name][0]);
  setText($('#paneDesc'), PANES[name][1]);
  $('.settings-panes').scrollTop = 0;
  if (name === 'schedule') renderScheduleForm();
}

document.querySelectorAll<HTMLElement>('.nav-tab').forEach((b) => b.addEventListener('click', () => showPane(b.dataset.pane as Pane)));
$('.settings-tabs').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  const tabs = [...document.querySelectorAll<HTMLElement>('.nav-tab')];
  const i = tabs.indexOf(document.activeElement as HTMLElement);
  const next = tabs[(i + (e.key === 'ArrowDown' ? 1 : tabs.length - 1)) % tabs.length];
  if (!next) return;
  next.focus();
  showPane(next.dataset.pane as Pane);
});

// day chips
let formDays = new Set<number>();
$('#setDays').innerHTML = WEEK_ORDER.map((d) => `<button type="button" class="day" data-day="${d}" aria-pressed="false">${DAY_NAMES[d]}</button>`).join('');
$('#setDays').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-day]');
  if (!b) return;
  const d = Number(b.dataset.day);
  formDays.has(d) ? formDays.delete(d) : formDays.add(d);
  renderScheduleForm();
});
/** "1,2,3" from a preset button's data-days -> [1, 2, 3] */
const presetDays = (b: HTMLElement) => (b.dataset.days || '').split(',').map(Number);
document.querySelectorAll<HTMLElement>('[data-days]').forEach((b) =>
  b.addEventListener('click', () => {
    formDays = new Set(presetDays(b));
    renderScheduleForm();
  })
);

function renderTimelineTicks(): void {
  // Positions are set through the DOM: the page's CSP blocks inline style attributes.
  $('#timelineTicks').replaceChildren(
    ...[0, 6, 12, 18, 24].map((h) => {
      const el = document.createElement('span');
      el.style.left = `${(h / 24) * 100}%`;
      el.textContent = fmtTime(`${h % 24}:00`).replace(':00', '');
      return el;
    })
  );
}

function renderScheduleForm(): void {
  const on = $<HTMLInputElement>('#setSchedule').checked;
  const start = $<HTMLInputElement>('#setStart').value || '00:00';
  const end = $<HTMLInputElement>('#setEnd').value || '07:00';
  $('#scheduleBody').classList.toggle('off', !on);
  $('#scheduleBody').querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button').forEach((el) => (el.disabled = !on));

  document.querySelectorAll<HTMLElement>('#setDays .day').forEach((b) => {
    const sel = formDays.has(Number(b.dataset.day));
    b.classList.toggle('on', sel);
    b.setAttribute('aria-pressed', String(sel));
  });
  const byNumber = (x: number, y: number) => x - y;
  const key = [...formDays].sort(byNumber).join(',');
  document.querySelectorAll<HTMLElement>('[data-days]').forEach((b) => b.classList.toggle('on', presetDays(b).sort(byNumber).join(',') === key));

  // 24-hour bar with the download window filled in
  const a = toMinutes(start);
  const b = toMinutes(end);
  const DAY = 24 * 60;
  const spans: [from: number, to: number][] = a === b ? [[0, DAY]] : a < b ? [[a, b]] : [[a, DAY], [0, b]];
  const track = $('#timelineTrack');
  track.querySelectorAll('.timeline-win').forEach((el) => el.remove());
  for (const [x, y] of spans) {
    const el = document.createElement('span');
    el.className = 'timeline-win';
    el.style.left = `${(x / DAY) * 100}%`;
    el.style.width = `${((y - x) / DAY) * 100}%`;
    track.prepend(el);
  }
  const now = new Date();
  $('#timelineNow').style.left = `${((now.getHours() * 60 + now.getMinutes()) / DAY) * 100}%`;
  $('#timelineNow').title = `Now, ${now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;

  const summary = $('#scheduleSummary');
  summary.classList.toggle('err', on && !formDays.size);
  if (!on) {
    summary.textContent = 'The schedule is off. Downloads start as soon as you add them.';
  } else if (!formDays.size) {
    summary.textContent = 'Pick at least one day.';
  } else {
    const len = windowLength(start, end);
    summary.innerHTML = a === b
      ? `Downloads run <strong>all day</strong>, ${esc(daysText([...formDays]))}.`
      : `Downloads run from <strong>${esc(fmtTime(start))}</strong> to <strong>${esc(fmtTime(end))}</strong>${a > b ? ' the next morning' : ''}, ${esc(daysText([...formDays]))}. That's ${esc(fmtDuration(len))} a day.`;
  }
}
$<HTMLInputElement>('#setSchedule').addEventListener('change', renderScheduleForm);
$<HTMLInputElement>('#setStart').addEventListener('input', renderScheduleForm);
$<HTMLInputElement>('#setEnd').addEventListener('input', renderScheduleForm);

function openSettings(pane: Pane = 'general'): void {
  const s = state.settings;
  if (!s) return;
  $<HTMLSelectElement>('#setMode').value = s.mode;
  $<HTMLInputElement>('#setDir').value = s.downloadDir;
  $<HTMLInputElement>('#setSubfolder').checked = !!s.subfolderPerGame;
  $<HTMLInputElement>('#setConc').value = String(s.concurrency);
  $<HTMLInputElement>('#setResConc').value = String(s.resolveConcurrency);
  $<HTMLInputElement>('#setAwake').checked = !!s.preventSleep;
  $<HTMLInputElement>('#setCloseToTray').checked = !!s.closeToTray;
  $<HTMLInputElement>('#setSchedule').checked = !!s.scheduleEnabled;
  $<HTMLInputElement>('#setStart').value = s.scheduleStart;
  $<HTMLInputElement>('#setEnd').value = s.scheduleEnd;
  formDays = new Set(s.scheduleDays);
  renderTimelineTicks();
  renderScheduleForm();
  showPane(pane);
  $('#settingsModal').hidden = false;
}
function closeSettings(): void {
  $('#settingsModal').hidden = true;
}
function renderSettingsBadges(): void {
  $('#navScheduleBadge').hidden = !state.settings?.scheduleEnabled;
  $('#navAboutDot').hidden = update.status !== 'ready' && update.status !== 'available';
}
$('#openSettings').addEventListener('click', () => openSettings());
$('#openDebug').addEventListener('click', () => void api.openDebug());
$('#openProject').addEventListener('click', () => void api.openExternal('https://github.com/csdgamage/FitGirl-Repacks-Downloader'));
$('#closeSettings').addEventListener('click', closeSettings);
$('#closeSettingsX').addEventListener('click', closeSettings);
$('#settingsModal').addEventListener('mousedown', (e) => {
  if (e.target === e.currentTarget) closeSettings();
});
document.querySelectorAll<HTMLElement>('[data-step]').forEach((b) =>
  b.addEventListener('click', () => {
    const input = $<HTMLInputElement>(`#${b.dataset.target}`);
    const v = (parseInt(input.value, 10) || 0) + Number(b.dataset.step);
    input.value = String(Math.min(Number(input.max), Math.max(Number(input.min), v)));
  })
);
$('#setDirBtn').addEventListener('click', async (e) => {
  e.preventDefault();
  const dir = await api.chooseDir();
  if (dir) $<HTMLInputElement>('#setDir').value = dir;
});
$('#saveSettings').addEventListener('click', async () => {
  const scheduleOn = $<HTMLInputElement>('#setSchedule').checked;
  if (scheduleOn && (!formDays.size || !$<HTMLInputElement>('#setStart').value || !$<HTMLInputElement>('#setEnd').value)) {
    showPane('schedule');
    toast(!formDays.size ? 'Pick at least one day for the schedule.' : 'Set both a start and a stop time.', 'err', 4000);
    return;
  }
  savingSettings = true;
  try {
    state.settings = await api.saveSettings({
      mode: $<HTMLSelectElement>('#setMode').value as StartupMode,
      downloadDir: $<HTMLInputElement>('#setDir').value,
      subfolderPerGame: $<HTMLInputElement>('#setSubfolder').checked,
      concurrency: $<HTMLInputElement>('#setConc').value,
      resolveConcurrency: $<HTMLInputElement>('#setResConc').value,
      preventSleep: $<HTMLInputElement>('#setAwake').checked,
      closeToTray: $<HTMLInputElement>('#setCloseToTray').checked,
      scheduleEnabled: scheduleOn,
      scheduleStart: $<HTMLInputElement>('#setStart').value,
      scheduleEnd: $<HTMLInputElement>('#setEnd').value,
      scheduleDays: [...formDays],
    });
    closeSettings();
    renderFiles();
    renderSettingsBadges();
    applySchedule(await api.getSchedule());
  } finally {
    savingSettings = false;
  }
  const sc = state.schedule;
  const msg = !sc.enabled
    ? 'Settings saved.'
    : sc.open
      ? `Settings saved. Your download window is open until ${fmtTime(sc.end)}.`
      : `Settings saved. Downloads start at ${fmtTime(sc.start)}, ${untilText(sc.nextChange)}.`;
  toast(msg, 'ok', sc.enabled ? 6000 : 3000);
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#settingsModal').hidden) closeSettings();
  if (e.key === 'Escape' && !$('#linksModal').hidden) closeLinksModal();
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
    e.preventDefault();
    $<HTMLTextAreaElement>('#source').focus();
    $<HTMLTextAreaElement>('#source').select();
  }
});

api.onToast((t) => toast(t.text, t.kind, 9000));

// ---------- updates ----------
let update: UpdateState = { status: 'idle', current: '', latest: null, percent: 0, error: null };

function updateStatusText(u: UpdateState): string {
  switch (u.status) {
    case 'dev': return 'Updates are off when running from source';
    case 'checking': return 'Checking for updates…';
    case 'latest': return 'You have the latest version';
    case 'downloading': return `Downloading version ${u.latest}… ${u.percent || 0}%`;
    case 'ready': return `Version ${u.latest} is ready. It installs when you restart the app`;
    case 'available': return `Version ${u.latest} is out. Download it from the release page`;
    case 'error': return `Could not check for updates: ${u.error}`;
    default: return 'New versions install by themselves';
  }
}

function renderUpdate(u: UpdateState): void {
  const prev = update.status;
  update = u;
  setText($('#appVersion'), u.current ? `v${u.current}` : '');
  setText($('#navVersion'), u.current ? `Version ${u.current}` : '');
  setText($('#updateStatus'), updateStatusText(u));
  $('#updateStatus').classList.toggle('err', u.status === 'error');

  const btn = $('#updateBtn');
  btn.hidden = u.status !== 'ready' && u.status !== 'available';
  btn.classList.toggle('glow-ok', u.status === 'ready');
  setText($('.label', btn), u.status === 'ready' ? 'Restart to update' : `Update to ${u.latest}`);
  btn.title = u.status === 'ready' ? `Install version ${u.latest} now` : 'Open the download page';

  const check = $<HTMLButtonElement>('#checkUpdates');
  check.disabled = u.status === 'dev' || u.status === 'downloading';
  check.classList.toggle('loading', u.status === 'checking');
  setText($('.label', check), u.status === 'ready' ? 'Restart now' : u.status === 'available' ? 'Download' : 'Check now');

  renderSettingsBadges();
  if (u.status !== prev) {
    if (u.status === 'ready') toast(`Version ${u.latest} is ready. Press "Restart to update", or it installs next time you close the app.`, 'ok', 10000);
    if (u.status === 'available') toast(`Version ${u.latest} is available. Press "Update" at the top to get it.`, 'info', 10000);
  }
}

function installUpdate(): void {
  const busy = state.tasks.some((t) => t.status === 'downloading' || t.status === 'resolving' || t.status === 'queued');
  if (busy && !confirm('Restarting pauses your downloads. They continue from where they stopped after the update. Restart now?')) return;
  void api.installUpdate();
}

function updateAction(): void {
  if (update.status === 'ready') return installUpdate();
  if (update.status === 'available') void api.openReleasePage();
}

$('#updateBtn').addEventListener('click', updateAction);
$<HTMLButtonElement>('#checkUpdates').addEventListener('click', async () => {
  if (update.status === 'ready' || update.status === 'available') return updateAction();
  const u = await api.checkForUpdates();
  if (u.status === 'latest') toast("You're on the latest version.", 'ok', 3000);
});
api.onUpdateState(renderUpdate);

// ---------- boot ----------
(async () => {
  hydrateIcons();
  if (api.platform === 'darwin') {
    $('#trayDesc').textContent = 'The close button hides the app to the menu bar and downloads keep going. Quit from the menu bar icon.';
  }
  state.settings = await api.getSettings();
  state.tasks = await api.listDownloads();
  state.schedule = await api.getSchedule();
  renderUpdate(await api.getUpdateState());
  state.view = state.tasks.length ? 'downloads' : 'files';
  setMode(state.settings.mode === 'links' ? 'links' : 'download');
  if (state.settings.mode === 'ask') $('#modeModal').hidden = false;
  else $<HTMLTextAreaElement>('#source').focus();
  if (state.tasks.some((t) => t.status === 'paused')) {
    toast('Unfinished downloads from last time are paused. Press "Resume all" to continue.', 'info', 8000);
  }
})();
