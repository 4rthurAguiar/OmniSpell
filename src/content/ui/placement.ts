// Where a floating panel (card, summary) goes in the viewport of the window it is mounted in: below its
// anchor when it fits, above otherwise, always clamped 8px inside the four edges.
import type { Rect } from './store.ts';

export interface Size {
  width: number;
  height: number;
}

export const VIEWPORT_MARGIN = 8;

export interface Placement {
  left: number;
  top: number;
  side: 'below' | 'above';
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(v, max));

/** `align: 'end'` lines the panel's right edge up with the anchor's (the summary under the badge). */
export function placePanel(anchor: Rect, size: Size, viewport: Size, options: { gap?: number; align?: 'start' | 'end' } = {}): Placement {
  const { gap = 6, align = 'start' } = options;
  const m = VIEWPORT_MARGIN;
  // CSS caps panels at calc(100vh/100vw - 16px), so the measured size never exceeds this.
  const height = Math.min(size.height, viewport.height - 2 * m);
  const width = Math.min(size.width, viewport.width - 2 * m);
  const below = anchor.bottom + gap;
  const above = anchor.top - gap - height;
  let side: Placement['side'];
  if (below + height <= viewport.height - m) side = 'below';
  else if (above >= m) side = 'above';
  else side = viewport.height - anchor.bottom >= anchor.top ? 'below' : 'above'; // neither fits: the roomier side
  const top = clamp(side === 'below' ? below : above, m, viewport.height - m - height);
  const left = clamp(align === 'start' ? anchor.left : anchor.right - width, m, viewport.width - m - width);
  return { left, top, side };
}
