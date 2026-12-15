import type { Category, Match } from '../shared/types';
import { ContentEditableAdapter, TextFieldAdapter, type EditorAdapter } from './editor-adapter';

/** Draws underlines for an editor and answers which match is under a point. */
export interface Highlighter {
  render(matches: Match[]): void;
  /** Re-aligns with the editor after scroll/resize. */
  sync(): void;
  hitTest(x: number, y: number): Match | null;
  rectOf(match: Match): DOMRect | null;
  destroy(): void;
}

const CATEGORIES: Category[] = ['spelling', 'grammar', 'style'];
export const CATEGORY_COLORS: Record<Category, string> = { spelling: '#e11d48', grammar: '#2563eb', style: '#d97706' };

const within = (r: DOMRect, x: number, y: number, pad = 2) =>
  x >= r.left && x <= r.right && y >= r.top - pad && y <= r.bottom + pad;

const parentOrHost = (el: Element): Element | null => el.parentElement ?? ((el.parentNode as ShadowRoot | null)?.host ?? null);

/**
 * Part of the element actually visible: its rect clipped by the viewport and by every scrolling/clipping
 * ancestor (crossing shadow roots). Null when fully scrolled out of view.
 */
export function visibleRect(el: Element): DOMRect | null {
  const r = el.getBoundingClientRect();
  let left = Math.max(r.left, 0);
  let top = Math.max(r.top, 0);
  let right = Math.min(r.right, innerWidth);
  let bottom = Math.min(r.bottom, innerHeight);
  const doc = el.ownerDocument;
  for (let p = parentOrHost(el); p && p !== doc.body && p !== doc.documentElement; p = parentOrHost(p)) {
    const s = getComputedStyle(p);
    if (!/(auto|scroll|hidden|clip)/.test(s.overflowX + s.overflowY)) continue;
    const pr = p.getBoundingClientRect();
    left = Math.max(left, pr.left);
    top = Math.max(top, pr.top);
    right = Math.min(right, pr.right);
    bottom = Math.min(bottom, pr.bottom);
  }
  return right > left && bottom > top ? new DOMRect(left, top, right - left, bottom - top) : null;
}

// ---------- contenteditable: CSS Custom Highlight API (no DOM mutation inside the editor) ----------

const HIGHLIGHT_CSS = CATEGORIES.map(
  (c) => `::highlight(mc-${c}){text-decoration:underline wavy ${CATEGORY_COLORS[c]};text-decoration-skip-ink:none;text-underline-offset:3px}`,
).join('\n');

const injectedStyles = new Map<Document | ShadowRoot, HTMLStyleElement>();

/** ::highlight() rules do not cross shadow boundaries, so they go into the editor's own root. */
function ensureHighlightStyle(root: Document | ShadowRoot): void {
  if (injectedStyles.get(root)?.isConnected) return;
  const style = document.createElement('style');
  style.textContent = HIGHLIGHT_CSS;
  (root instanceof Document ? (root.head ?? root.documentElement) : root).append(style);
  injectedStyles.set(root, style);
}

/** Removes everything the highlighters added to the page (used on teardown). */
export function removeHighlightStyles(): void {
  for (const style of injectedStyles.values()) style.remove();
  injectedStyles.clear();
  for (const c of CATEGORIES) CSS.highlights.delete(`mc-${c}`);
}

/** Caret position under a point; looks inside the editor's shadow root when it has one. */
function caretAt(el: HTMLElement, x: number, y: number): { node: Node; offset: number } | null {
  const doc = el.ownerDocument;
  const root = el.getRootNode();
  if (typeof doc.caretPositionFromPoint === 'function') {
    const pos = doc.caretPositionFromPoint(x, y, root instanceof ShadowRoot ? { shadowRoots: [root] } : undefined);
    return pos && { node: pos.offsetNode, offset: pos.offset };
  }
  const range = doc.caretRangeFromPoint?.(x, y);
  return range && { node: range.startContainer, offset: range.startOffset };
}

interface Entry {
  match: Match;
  range: Range;
}

// CSS.highlights is per document, so all contenteditable editors publish into shared named highlights.
const registry = new Map<object, Entry[]>();

function publish(): void {
  const all = [...registry.values()].flat();
  for (const c of CATEGORIES) {
    const ranges = all.filter((e) => e.match.category === c).map((e) => e.range);
    if (ranges.length) CSS.highlights.set(`mc-${c}`, new Highlight(...ranges));
    else CSS.highlights.delete(`mc-${c}`);
  }
}

class RangeHighlighter implements Highlighter {
  private entries: Entry[] = [];
  private readonly adapter: ContentEditableAdapter;

  constructor(adapter: ContentEditableAdapter) {
    this.adapter = adapter;
    ensureHighlightStyle(adapter.el.getRootNode() as Document | ShadowRoot);
  }

  render(matches: Match[]): void {
    this.adapter.getText(); // refresh offset -> Text node map
    this.entries = matches.flatMap((match) => {
      const range = this.adapter.rangeFor(match.offset, match.length);
      return range ? [{ match, range }] : [];
    });
    registry.set(this, this.entries);
    publish();
  }

  sync(): void {} // highlights follow layout natively

  /** CSS highlights get no mouse events: map the point to a text offset via the caret, then confirm with rects. */
  hitTest(x: number, y: number): Match | null {
    const caret = caretAt(this.adapter.el, x, y);
    const offset = caret && this.adapter.offsetAt(caret.node, caret.offset);
    if (offset === null) return null;
    const hit = this.entries.find(
      (e) =>
        e.match.offset <= offset &&
        offset <= e.match.offset + e.match.length &&
        [...e.range.getClientRects()].some((r) => within(r, x, y)),
    );
    return hit?.match ?? null;
  }

  rectOf(match: Match): DOMRect | null {
    return this.entries.find((e) => e.match.id === match.id)?.range.getBoundingClientRect() ?? null;
  }

  destroy(): void {
    registry.delete(this);
    publish();
  }
}

// ---------- <textarea>/<input>: mirror overlay copying the field's text layout ----------

const COPIED_STYLES = [
  'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'fontStretch', 'fontKerning',
  'letterSpacing', 'wordSpacing', 'textTransform', 'textIndent', 'textAlign', 'direction', 'tabSize',
  'lineHeight', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
  'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
  'whiteSpace', 'overflowWrap', 'wordBreak',
] as const;

class MirrorHighlighter implements Highlighter {
  private readonly box = document.createElement('div');
  private spans: { match: Match; span: HTMLSpanElement }[] = [];
  private readonly adapter: TextFieldAdapter;
  private readonly resize = new ResizeObserver(() => this.sync());
  private readonly onScroll = () => this.sync();

  constructor(adapter: TextFieldAdapter, layer: HTMLElement) {
    this.adapter = adapter;
    this.box.className = 'mirror';
    layer.append(this.box);
    adapter.el.addEventListener('scroll', this.onScroll, { passive: true });
    this.resize.observe(adapter.el);
  }

  render(matches: Match[]): void {
    const text = this.adapter.getText();
    const frag = document.createDocumentFragment();
    let pos = 0;
    this.spans = [];
    for (const match of [...matches].sort((a, b) => a.offset - b.offset)) {
      if (match.offset < pos) continue; // overlapping match
      const span = document.createElement('span');
      span.className = `u u-${match.category}`;
      span.textContent = text.slice(match.offset, match.offset + match.length);
      frag.append(text.slice(pos, match.offset), span);
      this.spans.push({ match, span });
      pos = match.offset + match.length;
    }
    frag.append(text.slice(pos) + '\u200b'); // keeps the line box of a trailing newline
    this.box.replaceChildren(frag);
    this.sync();
  }

  sync(): void {
    const el = this.adapter.el;
    const cs = getComputedStyle(el);
    const s = this.box.style;
    for (const p of COPIED_STYLES) s[p] = cs[p];
    const rect = el.getBoundingClientRect();
    // If an ancestor (e.g. a transformed <dialog> or <html>) offsets fixed positioning, compensate via the shadow host.
    const root = this.box.getRootNode();
    const hostRect = root instanceof ShadowRoot ? root.host.getBoundingClientRect() : null;
    const dx = hostRect ? hostRect.left : 0;
    const dy = hostRect ? hostRect.top : 0;
    Object.assign(s, { left: `${rect.left - dx}px`, top: `${rect.top - dy}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    // Hide what scrolling ancestors clip away, so underlines never float outside the field's container.
    const visible = rect.width && rect.height ? visibleRect(el) : null;
    s.display = visible ? 'block' : 'none';
    if (visible) {
      s.clipPath = `inset(${visible.top - rect.top}px ${rect.right - visible.right}px ${rect.bottom - visible.bottom}px ${visible.left - rect.left}px)`;
    }
    // Reserve the field's vertical scrollbar width so lines wrap at the same place.
    const scrollbar = el.offsetWidth - el.clientWidth - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
    s.paddingRight = `${parseFloat(cs.paddingRight) + Math.max(0, scrollbar)}px`;
    if (el instanceof HTMLInputElement) {
      // Single-line inputs center the text vertically: a line box as tall as the content box does the same.
      s.whiteSpace = 'pre';
      s.lineHeight = `${el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)}px`;
    }
    this.box.scrollTop = el.scrollTop;
    this.box.scrollLeft = el.scrollLeft;
  }

  hitTest(x: number, y: number): Match | null {
    if (!within(this.box.getBoundingClientRect(), x, y, 0)) return null;
    return this.spans.find(({ span }) => [...span.getClientRects()].some((r) => within(r, x, y)))?.match ?? null;
  }

  rectOf(match: Match): DOMRect | null {
    return this.spans.find((e) => e.match.id === match.id)?.span.getBoundingClientRect() ?? null;
  }

  destroy(): void {
    this.resize.disconnect();
    this.adapter.el.removeEventListener('scroll', this.onScroll);
    this.box.remove();
  }
}

export function createHighlighter(adapter: EditorAdapter, layer: HTMLElement): Highlighter {
  return adapter instanceof TextFieldAdapter ? new MirrorHighlighter(adapter, layer) : new RangeHighlighter(adapter as ContentEditableAdapter);
}
