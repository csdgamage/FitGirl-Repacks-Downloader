// Finds a Cloudflare Turnstile on a page and clicks its checkbox, as a person would.
//
// Ported from apollo_scraper's captcha.py. The widget's iframe sits in a *closed* shadow root that
// querySelector can't see, but the DevTools DOM tree fetched with pierce=true can; getContentQuads
// gives its viewport rectangle, independent of window size and DPI. The click goes through DevTools
// mouse events: trusted input that never moves the OS cursor, so it works with the window hidden or
// unfocused. The debugger is attached only for the lookup and the click, and detached while
// Cloudflare runs its check.
//
// A broken widget (never takes the click, spins, "Verification failed") only recovers on a reload,
// so after the clicks the page is reloaded, harder each time, before giving up.

import type { WebContents } from 'electron';

export interface TurnstileBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What one TurnstileClicker.step() did. */
export type TurnstileStep =
  | 'none' //      no unsolved widget showing
  | 'cleared' //   clicked, and the widget went away or holds a token
  | 'reloaded' //  clicks didn't take: the page was reloaded, so a fresh widget comes up
  | 'exhausted'; // clicks and reloads all used up: the user has to do it

// Turnstile writes its token into a hidden input once the checkbox passes.
const TURNSTILE_SOLVED_JS = `(() => {
  for (const el of document.querySelectorAll('input[name*="cf-turnstile-response"], input[name*="cf-response"]'))
    if (el.value) return true;
  return false;
})()`;

interface DomNode {
  nodeName: string;
  backendNodeId: number;
  attributes?: string[];
  children?: DomNode[];
  shadowRoots?: DomNode[];
  contentDocument?: DomNode;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);

/** Runs fn with the DevTools debugger attached, and detaches it again (unless it was already attached). */
async function withDebugger<T>(wc: WebContents, fn: (send: (method: string, params?: object) => Promise<any>) => Promise<T>): Promise<T> {
  const dbg = wc.debugger;
  const ours = !dbg.isAttached();
  if (ours) dbg.attach('1.3'); // throws when DevTools is open on the page
  try {
    return await fn((method, params) => dbg.sendCommand(method, params));
  } finally {
    if (ours && dbg.isAttached()) {
      try {
        dbg.detach();
      } catch {}
    }
  }
}

function* walk(node: DomNode): Generator<DomNode> {
  yield node;
  for (const c of node.children || []) yield* walk(c);
  for (const r of node.shadowRoots || []) yield* walk(r);
  if (node.contentDocument) yield* walk(node.contentDocument); // same-origin iframes
}

/** Viewport rectangle of the Turnstile widget, or null when none is rendered. */
export async function turnstileBox(wc: WebContents): Promise<TurnstileBox | null> {
  if (wc.isDestroyed()) return null;
  try {
    return await withDebugger(wc, async (send) => {
      const { root } = (await send('DOM.getDocument', { depth: -1, pierce: true })) as { root: DomNode };
      for (const node of walk(root)) {
        if (node.nodeName !== 'IFRAME') continue;
        const a = node.attributes || [];
        let src = '';
        for (let i = 0; i + 1 < a.length; i += 2) if (a[i] === 'src') src = a[i + 1];
        if (!src.includes('challenges.cloudflare.com')) continue;
        let quads: number[][];
        try {
          await send('DOM.scrollIntoViewIfNeeded', { backendNodeId: node.backendNodeId });
          ({ quads } = (await send('DOM.getContentQuads', { backendNodeId: node.backendNodeId })) as { quads: number[][] });
        } catch {
          continue; // not rendered (display: none)
        }
        for (const q of quads) {
          // x1, y1, x2, y2, x3, y3, x4, y4
          const xs = [q[0], q[2], q[4], q[6]];
          const ys = [q[1], q[3], q[5], q[7]];
          const w = Math.max(...xs) - Math.min(...xs);
          const h = Math.max(...ys) - Math.min(...ys);
          if (w > 1 && h > 1) return { x: Math.min(...xs), y: Math.min(...ys), w, h };
        }
      }
      return null;
    });
  } catch {
    return null; // mid-navigation, page gone, or DevTools open
  }
}

export async function turnstileSolved(wc: WebContents): Promise<boolean> {
  if (wc.isDestroyed()) return false;
  return Boolean(await wc.executeJavaScript(TURNSTILE_SOLVED_JS, true).catch(() => false));
}

/** True once no widget is showing (Cloudflare moved on) or one has a token. */
async function turnstileDone(wc: WebContents): Promise<boolean> {
  return !(await turnstileBox(wc)) || (await turnstileSolved(wc));
}

/** Left-click viewport point (x, y) through the page's input pipeline. */
async function cdpClick(wc: WebContents, x: number, y: number): Promise<void> {
  await withDebugger(wc, async (send) => {
    const move = (px: number, py: number) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py });
    // approach from a little way off rather than materialising on the checkbox
    await move(x - rand(30, 60), y - rand(15, 30));
    await sleep(rand(50, 120));
    await move(x - rand(4, 10), y - rand(2, 5));
    await sleep(rand(30, 80));
    await move(x, y);
    await sleep(rand(40, 100));
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await sleep(rand(50, 120));
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  });
}

async function waitFor(pred: () => Promise<boolean>, timeoutMs: number, stepMs: number, signal?: AbortSignal): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    if (signal?.aborted) return false;
    if (await pred().catch(() => false)) return true;
    if (Date.now() >= deadline) return false;
    await sleep(stepMs);
  }
}

export interface TurnstileClickerOptions {
  /** Reloads of a page whose widget won't take the click, before giving up. */
  reloads?: number;
  /** How long one click gets to clear the widget. */
  clickTimeoutMs?: number;
  log?: (line: string) => void;
}

/**
 * Clears the Turnstile on one page: clicks the checkbox (again if the widget re-rendered), and
 * reloads the page when the clicks don't take. Call step() from a polling loop while the page
 * shows a challenge; it does nothing when no unsolved widget is showing.
 */
export class TurnstileClicker {
  private readonly wc: WebContents;
  private readonly reloads: number;
  private readonly clickTimeoutMs: number;
  private readonly log: (line: string) => void;
  private reloadsUsed = 0;
  private gaveUp = false;
  /** Checkbox clicks made so far. */
  clicks = 0;

  constructor(wc: WebContents, { reloads = 2, clickTimeoutMs = 10000, log = () => {} }: TurnstileClickerOptions = {}) {
    this.wc = wc;
    this.reloads = reloads;
    this.clickTimeoutMs = clickTimeoutMs;
    this.log = log;
  }

  get exhausted(): boolean {
    return this.gaveUp;
  }

  async step(signal?: AbortSignal): Promise<TurnstileStep> {
    if (this.gaveUp) return 'exhausted';
    let box = await turnstileBox(this.wc);
    if (!box || (await turnstileSolved(this.wc))) return 'none';

    for (let i = 0; i < 2 && box; i++) {
      if (signal?.aborted || this.wc.isDestroyed()) return 'none';
      // the checkbox sits at the left edge of the (300 x 65) widget, vertically centred
      const x = box.x + 24;
      const y = box.y + box.h / 2;
      this.clicks++;
      this.log(`turnstile click ${this.clicks} at ${Math.round(x)},${Math.round(y)}`);
      try {
        await cdpClick(this.wc, x, y);
      } catch (e) {
        this.log(`turnstile click failed: ${e instanceof Error ? e.message : e}`);
      }
      if (await waitFor(() => turnstileDone(this.wc), this.clickTimeoutMs, 500, signal)) {
        this.log('turnstile cleared');
        return 'cleared';
      }
      box = await turnstileBox(this.wc);
    }
    if (!box) return 'cleared';

    if (this.reloadsUsed >= this.reloads) {
      this.gaveUp = true;
      this.log('turnstile still stuck: giving up');
      return 'exhausted';
    }
    this.reloadsUsed++;
    this.log(`turnstile stuck: reloading the page (${this.reloadsUsed}/${this.reloads})`);
    // harder each time: a plain reload, then one that skips the cache
    if (this.reloadsUsed === 1) this.wc.reload();
    else this.wc.reloadIgnoringCache();
    return 'reloaded';
  }
}
