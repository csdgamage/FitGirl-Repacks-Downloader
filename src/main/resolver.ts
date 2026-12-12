// Turns a fuckingfast.co file page into its direct download link.
//
// Current site (HTMX layout, mid-2026): the DOWNLOAD button sends `POST /f/<id>/go` through htmx
// (with a Cloudflare Turnstile token), and the reply carries the file URL in an `HX-Redirect`
// header: https://dl.fuckingfast.co/dl/<token>. htmx then navigates there.
// Older layout: the page contained window.open("https://fuckingfast.co/dl/...").
//
// The page sits behind Cloudflare, so it is loaded in a hidden Chromium window that shares the
// app's session. Inside the page we hook XHR / fetch / window.open to read the link as soon as the
// server sends it, and we also catch the final navigation or download. If nothing turns up, the
// Turnstile checkbox is clicked for the user (see turnstile.ts); when that fails too, the window is
// shown so the user can click the Turnstile box or DOWNLOAD themselves. The link is still captured,
// and the Cloudflare cookie is reused for later files.

import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, type Session } from 'electron';
import { TurnstileClicker, type TurnstileStep } from './turnstile';

const DL_SRC = String.raw`https?:\/\/(?:dl\.fuckingfast\.co\/[^\s"'<>\\)]+|(?:www\.)?fuckingfast\.co\/dl\/[^\s"'<>\\)]+)`;
export const DL_RE = new RegExp(DL_SRC);

/** Why the lookup window is shown: a Cloudflare check, or the DOWNLOAD button needs a real click. */
export type NeedsUserReason = 'challenge' | 'click';

/** What PROBE returns from the page. */
interface PageInfo {
  dl: string | null;
  title: string;
  text: string;
  rateLimited: boolean;
  hasButton: boolean;
  ready: DocumentReadyState;
}
type DocumentReadyState = 'loading' | 'interactive' | 'complete';

type Capture = (url: string, source: string, isDownload?: boolean) => void;

export interface ResolveOptions {
  signal?: AbortSignal;
  hiddenTimeoutMs?: number;
  visibleTimeoutMs?: number;
}

// Runs in the page's main world. Safe to call repeatedly: it installs the hooks once per document.
const HOOK = `(() => {
  if (window.__ff) return true;
  const DL = new RegExp(${JSON.stringify(DL_SRC)});
  const ff = (window.__ff = { links: [], log: [], rateLimited: false });
  const log = (s) => { if (ff.log.length < 200) ff.log.push(new Date().toISOString().slice(11, 19) + ' ' + s); };
  const note = (u, src) => {
    if (!u) return;
    u = String(u).trim();
    if (u.startsWith('{')) { try { u = JSON.parse(u).path || ''; } catch {} }
    try { u = new URL(u, location.href).href; } catch {}
    log(src + ': ' + u);
    if (DL.test(u) && !ff.links.includes(u)) ff.links.push(u);
  };
  const xo = XMLHttpRequest.prototype.open, xs = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__ffu = m + ' ' + u; return xo.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function () {
    log('xhr ' + this.__ffu);
    this.addEventListener('readystatechange', () => {
      if (this.readyState >= 2 && !this.__ffh) {
        this.__ffh = true;
        let h = null;
        try { h = this.getResponseHeader('HX-Redirect') || this.getResponseHeader('HX-Location') || this.getResponseHeader('Location'); } catch {}
        log('xhr ' + this.__ffu + ' -> ' + this.status);
        if (this.status === 429) ff.rateLimited = true;
        note(h, 'header');
      }
      if (this.readyState === 4) {
        const m = typeof this.responseText === 'string' && this.responseText.match(DL);
        if (m) note(m[0], 'xhr-body');
      }
    });
    return xs.apply(this, arguments);
  };
  const of = window.fetch;
  window.fetch = async function (...a) {
    const r = await of.apply(this, a);
    try {
      log('fetch ' + (a[0] && a[0].url || a[0]) + ' -> ' + r.status);
      if (r.status === 429) ff.rateLimited = true;
      note(r.headers.get('HX-Redirect') || r.headers.get('HX-Location'), 'fetch-header');
    } catch {}
    return r;
  };
  const oo = window.open;
  window.open = function (u, ...rest) {
    note(u, 'window.open');
    try { if (u && DL.test(new URL(u, location.href).href)) return null; } catch {}
    return oo.call(this, u, ...rest);
  };
  return true;
})()`;

const PROBE = `(() => {
  const ff = window.__ff || { links: [], log: [] };
  const html = document.documentElement ? document.documentElement.outerHTML : '';
  const m = html.match(new RegExp(${JSON.stringify(DL_SRC)}));
  const text = document.body ? document.body.innerText.slice(0, 3000) : '';
  const btn = document.querySelector('[hx-post$="/go"], [hx-get$="/go"], a.link-button, button.link-button');
  return {
    dl: ff.links[0] || (m ? m[0].replace(/&amp;/g, '&') : null),
    title: document.title || '',
    text,
    rateLimited: !!ff.rateLimited,
    hasButton: !!btn,
    ready: document.readyState,
  };
})()`;

// Click the DOWNLOAD button (the first click on these hosters often only opens an ad).
const CLICK_DOWNLOAD = `(() => {
  let btn = document.querySelector('[hx-post$="/go"], [hx-get$="/go"], a.link-button, button.link-button');
  if (!btn) {
    btn = [...document.querySelectorAll('button, a, [onclick], [hx-post], [hx-get]')]
      .find((e) => /download/i.test(e.textContent || '') && !/premium|vpn|\\bads?\\b/i.test(e.textContent || ''));
  }
  if (!btn) return false;
  btn.click();
  return true;
})()`;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A main-frame load that failed before the hoster page ever appeared (DNS, connection, TLS). */
export function loadErrorMessage(code: number, desc: string): string {
  const what = desc || `error ${code}`;
  if (code === -106) return `No internet connection (${what})`;
  if (code === -105 || code === -137) {
    return `Could not look up fuckingfast.co (${what}). Your internet provider or DNS may block it: try a VPN, or set your DNS to 1.1.1.1 or 8.8.8.8`;
  }
  return `Could not connect to fuckingfast.co (${what}). A firewall, antivirus, VPN or your internet provider may be blocking it`;
}

export class Resolver {
  private readonly ses: Session;
  private readonly onNeedsUser: (reason: NeedsUserReason, pageUrl: string) => void;
  private readonly captures = new Map<number, Capture>(); // webContents.id -> capture callback

  constructor(ses: Session, { onNeedsUser }: { onNeedsUser?: (reason: NeedsUserReason, pageUrl: string) => void } = {}) {
    this.ses = ses;
    this.onNeedsUser = onNeedsUser || (() => {});

    // A resolver window that starts a real download: cancel it and keep its URL.
    ses.on('will-download', (event, item, wc) => {
      const cb = wc && this.captures.get(wc.id);
      if (cb) {
        event.preventDefault();
        cb(item.getURL(), 'download', true);
      }
    });
  }

  async resolve(pageUrl: string, { signal, hiddenTimeoutMs = 60000, visibleTimeoutMs = 240000 }: ResolveOptions = {}): Promise<string> {
    const win = new BrowserWindow({
      show: false,
      width: 960,
      height: 760,
      title: 'FR Downloader: getting link',
      autoHideMenuBar: true,
      webPreferences: {
        session: this.ses,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    const wc = win.webContents;
    const navLog: string[] = [];
    let captured: string | null = null;
    const capture: Capture = (url, source, isDownload = false) => {
      navLog.push(`${source}: ${url}`);
      if (captured) return;
      let host = '';
      try {
        host = new URL(url).hostname;
      } catch {}
      // A download started from this window on the hoster's domain is the file itself.
      if (DL_RE.test(url) || (isDownload && /(^|\.)fuckingfast\.co$/.test(host))) captured = url;
    };
    const capturedUrl = () => captured;
    this.captures.set(wc.id, capture);

    wc.setWindowOpenHandler(({ url }) => {
      capture(url, 'popup');
      return { action: 'deny' }; // ad pop-ups
    });
    wc.on('will-navigate', (e, url) => {
      let host = '';
      try {
        host = new URL(url).hostname;
      } catch {}
      if (DL_RE.test(url)) {
        e.preventDefault();
        capture(url, 'navigate');
      } else if (!/(^|\.)(fuckingfast\.co|cloudflare\.com)$/.test(host)) {
        navLog.push(`blocked navigation: ${url}`);
        e.preventDefault(); // ad redirects
      }
    });
    // Whether the hoster (or Cloudflare) answered at all, and the last load failure before it did.
    let committed = false;
    type LoadError = { code: number; desc: string };
    let loadError: LoadError | null = null;
    const lastLoadError = (): LoadError | null => loadError;
    wc.on('did-navigate', (_e, url, code) => {
      committed = true;
      navLog.push(`loaded ${code}: ${url}`);
    });
    wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
      navLog.push(`load failed${isMainFrame ? '' : ' (frame)'} ${code} ${desc}: ${url}`);
      // -3 (ERR_ABORTED) is a navigation we cancelled or a download we took over: not an error.
      if (isMainFrame && code !== -3 && !committed) loadError = { code, desc };
    });
    wc.on('render-process-gone', (_e, d) => navLog.push(`page process gone: ${d.reason} (${d.exitCode})`));
    wc.on('dom-ready', () => wc.executeJavaScript(HOOK, true).catch(() => {}));

    let lastInfo: PageInfo | null = null;
    try {
      navLog.push(`start ${process.platform} ${process.arch} electron ${process.versions.electron}`);
      wc.loadURL(pageUrl).catch(() => {}); // failures arrive through did-fail-load
      const start = Date.now();
      let loadRetries = 0;
      let shown = false;
      let challengeSince: number | null = null;
      let pageSince: number | null = null; // when the real file page (not the challenge) appeared
      let clicks = 0;
      let lastClick = 0;
      // Clicks + one reload fit in the hidden timeout; past that the user gets the window.
      const turnstile = new TurnstileClicker(wc, { reloads: 1, clickTimeoutMs: 8000, log: (l) => navLog.push(l) });
      let lastWidgetCheck = 0;
      const widgetStep = async (): Promise<TurnstileStep | null> => {
        if (shown || Date.now() - lastWidgetCheck < 1500) return null;
        const step = await turnstile.step(signal);
        lastWidgetCheck = Date.now();
        return step;
      };

      const show = (reason: NeedsUserReason) => {
        if (shown) return;
        shown = true;
        win.setTitle(reason === 'challenge' ? 'Verify you are human (this window closes by itself)' : 'Click DOWNLOAD (this window closes by itself)');
        win.show();
        // macOS doesn't bring a background app forward for win.focus(), so the window would open
        // behind other apps and the lookup would time out unseen.
        if (process.platform === 'darwin') app.focus({ steal: true });
        win.focus();
        this.onNeedsUser(reason, pageUrl);
      };

      while (true) {
        if (signal && signal.aborted) throw new Error('Cancelled');
        if (win.isDestroyed()) throw new Error('The lookup window was closed');
        // Read through a function: TypeScript can't see that the capture callback sets it.
        const got = capturedUrl();
        if (got) return got;

        // The page never loaded: retry twice (networks blip), then say why instead of waiting.
        // Read through a function: TypeScript can't see that the did-fail-load handler sets it.
        const failed = lastLoadError();
        if (failed) {
          if (loadRetries >= 2) throw new Error(loadErrorMessage(failed.code, failed.desc));
          loadRetries++;
          loadError = null;
          navLog.push(`retry load ${loadRetries}`);
          await sleep(1500 * loadRetries);
          wc.loadURL(pageUrl).catch(() => {});
          continue;
        }

        let info: PageInfo | null = null;
        try {
          await wc.executeJavaScript(HOOK, true);
          info = (await wc.executeJavaScript(PROBE, true)) as PageInfo;
        } catch {
          // mid-navigation (Cloudflare reloads the page after its check)
        }

        if (info) {
          lastInfo = info;
          if (info.dl) return info.dl;
          const head = info.title + ' ' + info.text.slice(0, 400);
          const isChallenge = /just a moment|attention required|verify you are human|checking your browser/i.test(head);

          if (isChallenge) {
            pageSince = null;
            challengeSince = challengeSince || Date.now();
            // Give Cloudflare a moment to pass by itself, then click its checkbox.
            const step: TurnstileStep | null = Date.now() - challengeSince > 2500 ? await widgetStep() : null;
            if (step === 'reloaded' || step === 'cleared') challengeSince = Date.now(); // let the new page settle
            else if (turnstile.exhausted || Date.now() - challengeSince > 15000) show('challenge');
          } else if (info.ready !== 'loading' && info.text.length) {
            challengeSince = null;
            pageSince = pageSince || Date.now();
            if (info.rateLimited || /rate.?limit|too many (requests|downloads)/i.test(info.text)) {
              throw new Error('Hoster rate limit: wait a few minutes and retry');
            }
            if (/file (was )?not found|file has been (deleted|removed)|no longer available/i.test(info.text)) {
              throw new Error('File not found on hoster (removed?)');
            }
            // A Turnstile on the file page itself (the DOWNLOAD request needs its token): click it.
            const step: TurnstileStep | null = Date.now() - pageSince > 1500 ? await widgetStep() : null;
            if (step === 'cleared' || step === 'reloaded') {
              // token in hand, or a fresh page: press DOWNLOAD again from the start
              pageSince = step === 'cleared' ? Date.now() : null;
              clicks = 0;
              lastClick = 0;
              continue;
            }
            if (turnstile.exhausted) show('click');
            // Up to 3 automatic clicks, a few seconds apart, after the page has settled.
            if (!shown && clicks < 3 && Date.now() - pageSince > 1500 && Date.now() - lastClick > 2500) {
              const ok = (await wc.executeJavaScript(CLICK_DOWNLOAD, true).catch(() => false)) as boolean;
              lastClick = Date.now();
              clicks++;
              navLog.push(`auto-click ${clicks}: ${ok ? 'button found' : 'no button'}`);
            }
            // Still nothing (e.g. Turnstile wants a click): let the user press DOWNLOAD.
            if (Date.now() - pageSince > 16000) show('click');
          }
        }

        const limit = shown ? visibleTimeoutMs : hiddenTimeoutMs;
        if (Date.now() - start > limit) {
          throw new Error(
            committed
              ? 'Timed out waiting for the download link'
              : 'fuckingfast.co did not answer. A firewall, antivirus, VPN or your internet provider may be blocking it'
          );
        }
        await sleep(500);
      }
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      if (!/Cancelled/.test(err.message)) {
        const where = await this.saveDebug(win, pageUrl, err, lastInfo, navLog);
        if (where) err.message += ` (details saved in ${where})`;
      }
      throw err;
    } finally {
      this.captures.delete(wc.id);
      if (!win.isDestroyed()) win.destroy();
    }
  }

  // Screenshot + HTML + event log of a failed lookup, so layout changes can be diagnosed.
  private async saveDebug(win: BrowserWindow, pageUrl: string, err: Error, info: PageInfo | null, navLog: string[]): Promise<string | null> {
    try {
      if (win.isDestroyed()) return null;
      const dir = path.join(app.getPath('userData'), 'debug');
      fs.mkdirSync(dir, { recursive: true });
      const id = (pageUrl.split('#')[0].split('/').pop() || 'page').replace(/[^\w-]/g, '');
      const base = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${id}`);
      const wc = win.webContents;
      const html = (await wc.executeJavaScript('document.documentElement.outerHTML', true).catch(() => '')) as string;
      const pageLog = (await wc.executeJavaScript('(window.__ff && window.__ff.log) || []', true).catch(() => [])) as string[];
      const png = await wc.capturePage().catch(() => null);
      fs.writeFileSync(base + '.html', html || '');
      if (png && !png.isEmpty()) fs.writeFileSync(base + '.png', png.toPNG());
      fs.writeFileSync(
        base + '.txt',
        [
          `page: ${pageUrl}`,
          `current url: ${wc.getURL()}`,
          `error: ${err.message}`,
          `title: ${info ? info.title : '(none)'}`,
          `download button found: ${info ? info.hasButton : '?'}`,
          '',
          '--- window events ---',
          ...navLog,
          '',
          '--- page network log ---',
          ...pageLog,
          '',
          '--- page text ---',
          info ? info.text : '',
        ].join('\n')
      );
      // keep the folder small
      const files = fs.readdirSync(dir).sort();
      for (const f of files.slice(0, Math.max(0, files.length - 60))) fs.rmSync(path.join(dir, f), { force: true });
      return dir;
    } catch {
      return null;
    }
  }
}
