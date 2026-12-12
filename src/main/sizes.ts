// Reads the file size a fuckingfast.co file page shows ("Size: 2.0GB | Downloads: 122176"),
// so the interface can tell how much a repack weighs before anything is downloaded.
//
// A plain fetch through the app's session is tried first: it works once the Cloudflare cookie is
// set. Otherwise the page is loaded in a hidden window that passes the check by itself, with the
// Turnstile checkbox clicked if one shows (see turnstile.ts). The window is never shown: a size is
// only an estimate, so a failure just means "unknown".

import { BrowserWindow, type Session } from 'electron';
import { TurnstileClicker } from './turnstile';

const UNITS: Record<string, number> = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 };

/** "Size: 2.0GB" -> bytes (the hoster rounds to one decimal), or null if the text has no size. */
export function parseSize(text: string): number | null {
  const m = /\bSize:\s*([\d.,]+)\s*([KMGT]?)i?B\b/i.exec(text);
  if (!m) return null;
  const n = parseFloat(m[1].replace(',', '.'));
  const unit = UNITS[(m[2] || '').toUpperCase() + 'B'];
  return isFinite(n) && unit ? Math.round(n * unit) : null;
}

const NOT_FOUND = /file (was )?not found|file has been (deleted|removed)|no longer available/i;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class SizeProbe {
  private readonly ses: Session;
  private readonly cache = new Map<string, number>(); // file id -> bytes

  constructor(ses: Session) {
    this.ses = ses;
  }

  /** The size the page shows, in bytes; null when it can't be read. */
  async size(pageUrl: string, signal?: AbortSignal): Promise<number | null> {
    const id = pageUrl.split('#')[0].replace(/\/+$/, '');
    const hit = this.cache.get(id);
    if (hit !== undefined) return hit;
    const bytes = (await this.viaFetch(id)) ?? (signal?.aborted ? null : await this.viaWindow(id, signal));
    if (bytes !== null) this.cache.set(id, bytes);
    return bytes;
  }

  private async viaFetch(url: string): Promise<number | null> {
    try {
      const res = await this.ses.fetch(url, { cache: 'no-store' });
      if (!res.ok) return null; // 403/503: Cloudflare's check
      return parseSize(await res.text());
    } catch {
      return null;
    }
  }

  private async viaWindow(url: string, signal?: AbortSignal, timeoutMs = 30000): Promise<number | null> {
    const win = new BrowserWindow({
      show: false,
      width: 960,
      height: 760,
      webPreferences: { session: this.ses, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    const wc = win.webContents;
    wc.setWindowOpenHandler(() => ({ action: 'deny' })); // ad pop-ups
    wc.on('will-navigate', (e, to) => {
      let host = '';
      try {
        host = new URL(to).hostname;
      } catch {}
      if (!/(^|\.)(fuckingfast\.co|cloudflare\.com)$/.test(host)) e.preventDefault(); // ad redirects
    });
    try {
      wc.loadURL(url).catch(() => {}); // load errors end in the timeout
      const start = Date.now();
      const turnstile = new TurnstileClicker(wc, { reloads: 0, clickTimeoutMs: 8000 });
      let lastWidgetCheck = start;
      while (Date.now() - start < timeoutMs) {
        if (signal?.aborted || win.isDestroyed()) return null;
        const text = (await wc
          .executeJavaScript('document.body ? document.body.innerText.slice(0, 4000) : ""', true)
          .catch(() => '')) as string; // mid-navigation while Cloudflare reloads the page
        const bytes = parseSize(text);
        if (bytes !== null) return bytes;
        if (NOT_FOUND.test(text)) return null;
        if (!turnstile.exhausted && Date.now() - lastWidgetCheck > 2500) {
          await turnstile.step(signal);
          lastWidgetCheck = Date.now();
        }
        await sleep(400);
      }
      return null;
    } finally {
      if (!win.isDestroyed()) win.destroy();
    }
  }
}
