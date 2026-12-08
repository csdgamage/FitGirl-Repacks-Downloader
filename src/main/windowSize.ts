// How big the main window opens. Kept free of Electron imports so it can be checked with plain Node.

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The window's own smallest size; smaller screens lower it (see minSizeFor). */
export const MIN_WIDTH = 820;
export const MIN_HEIGHT = 600;

/** Room left around a new window, so it never touches the screen edges or hides under a panel. */
const MARGIN_X = 40;
const MARGIN_Y = 32;

/** The smallest size the window may take on a screen (a small, scaled laptop screen can be under 820 x 600). */
export function minSizeFor(area: Rect): { width: number; height: number } {
  return {
    width: Math.min(MIN_WIDTH, area.width - MARGIN_X),
    height: Math.min(MIN_HEIGHT, area.height - MARGIN_Y),
  };
}

/**
 * A new window: most of the screen (85% x 88%), at most 1680 x 1120, at least 1100 x 760 when the
 * screen has room for it, and always inside the screen with a margin. Centered.
 */
export function defaultBounds(area: Rect): Rect {
  const fitW = area.width - MARGIN_X;
  const fitH = area.height - MARGIN_Y;
  const width = Math.round(Math.min(fitW, Math.max(1100, Math.min(1680, area.width * 0.85))));
  const height = Math.round(Math.min(fitH, Math.max(760, Math.min(1120, area.height * 0.88))));
  return {
    x: area.x + Math.round((area.width - width) / 2),
    y: area.y + Math.round((area.height - height) / 2),
    width,
    height,
  };
}

/** A saved window is reused only if it still lies inside one of the screens (give or take a little). */
export function fitsOnScreen(b: Rect, areas: Rect[]): boolean {
  return areas.some((a) => b.x >= a.x - 20 && b.y >= a.y - 20 && b.x + b.width <= a.x + a.width + 20 && b.y + b.height <= a.y + a.height + 20);
}
