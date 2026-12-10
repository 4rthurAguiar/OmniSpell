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

// ---------- contenteditable: CSS Custom Highlight API (no DOM mutation inside the editor) ----------

const HIGHLIGHT_CSS = CATEGORIES.map(
  (c) => `::highlight(mc-${c}){text-decoration:underline wavy ${CATEGORY_COLORS[c]};text-decoration-skip-ink:none;text-underline-offset:3px}`,
).join('\n');

const styledRoots = new WeakSet<Document | ShadowRoot>();

/** ::highlight() rules do not cross shadow boundaries, so they go into the editor's own root. */
function ensureHighlightStyle(root: Document | ShadowRoot): void {
  if (styledRoots.has(root)) return;
  styledRoots.add(root);
  const style = document.createElement('style');
  style.textContent = HIGHLIGHT_CSS;
  (root instanceof Document ? (root.head ?? root.documentElement) : root).append(style);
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

  hitTest(x: number, y: number): Match | null {
    return this.entries.find((e) => [...e.range.getClientRects()].some((r) => within(r, x, y)))?.match ?? null;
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
    Object.assign(s, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    s.display = rect.width && rect.height ? 'block' : 'none';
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
