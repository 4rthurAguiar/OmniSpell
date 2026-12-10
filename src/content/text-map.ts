// Text <-> DOM mapping for contenteditable editors. Dependency-free: the tests run it under jsdom.

/** A mapped Text node and the offset of its first character in the extracted text. */
export interface TextSlice {
  node: Text;
  start: number;
}

/** Extracted plain text plus the exact charOffset -> { textNode, localOffset } table (sorted by start). */
export interface TextMap {
  text: string;
  slices: TextSlice[];
}

/** Marks DOM owned by the extension that must never be read as editor text. */
export const WIDGET_ATTR = 'data-omnispell-widget';

const BLOCK_TAGS =
  /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|CAPTION|DD|DETAILS|DIALOG|DIV|DL|DT|FIELDSET|FIGCAPTION|FIGURE|FOOTER|FORM|H[1-6]|HEADER|HGROUP|HR|LI|MAIN|NAV|OL|P|PRE|SECTION|SUMMARY|TABLE|TBODY|TD|TFOOT|TH|THEAD|TR|UL)$/;
const SKIPPED_TAGS = /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT|SPELLCHECK-EXT-ROOT)$/;

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const SHOW_ELEMENT_AND_TEXT = 0x1 | 0x4;
const FILTER_ACCEPT = 1;
const FILTER_REJECT = 2; // TreeWalker: skips the whole subtree

/** Hidden elements and extension widgets: their text is not part of what the user sees. */
export function isIgnoredElement(el: Element): boolean {
  if (SKIPPED_TAGS.test(el.nodeName) || el.hasAttribute(WIDGET_ATTR)) return true;
  if (el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('hidden')) return true;
  const style = el.ownerDocument.defaultView?.getComputedStyle(el);
  return !!style && (style.display === 'none' || style.visibility === 'hidden');
}

/** Source-formatting whitespace ("\n    " between blocks) that the browser collapses away. */
function isCollapsedWhitespace(node: Text): boolean {
  if (!/^\s*$/.test(node.data) || !node.data.includes('\n')) return false;
  const parent = node.parentElement;
  const ws = parent ? (parent.ownerDocument.defaultView?.getComputedStyle(parent).whiteSpace ?? '') : '';
  return ws === '' || ws === 'normal' || ws === 'nowrap';
}

/**
 * Walks the editor with a TreeWalker. A "\n" is emitted for <br> and whenever text moves into a different
 * block element (<p>, <div>, <li>, ...), so sentences of different blocks never merge. Synthetic "\n"
 * characters belong to no Text node; every other character maps to exactly one Text node.
 */
export function buildTextMap(root: Element): TextMap {
  const slices: TextSlice[] = [];
  let text = '';
  let lastBlock: Node | null = null;

  const blockOf = (node: Node): Node => {
    for (let p = node.parentNode; p && p !== root; p = p.parentNode) if (BLOCK_TAGS.test(p.nodeName)) return p;
    return root;
  };
  const enterBlockOf = (node: Node) => {
    const block = blockOf(node);
    if (text && block !== lastBlock && !text.endsWith('\n')) text += '\n';
    lastBlock = block;
  };

  const walker = root.ownerDocument.createTreeWalker(root, SHOW_ELEMENT_AND_TEXT, {
    acceptNode: (n) => (n.nodeType === ELEMENT_NODE && isIgnoredElement(n as Element) ? FILTER_REJECT : FILTER_ACCEPT),
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === TEXT_NODE) {
      const node = n as Text;
      if (!node.data || isCollapsedWhitespace(node)) continue;
      enterBlockOf(node);
      slices.push({ node, start: text.length });
      text += node.data;
    } else if (n.nodeName === 'BR') {
      enterBlockOf(n);
      text += '\n';
    }
  }
  return { text, slices };
}

/**
 * Text offset -> (Text node, local offset). At a boundary between two nodes a range start goes to the
 * next node and a range end stays in the previous one. Offsets on synthetic "\n" map to null.
 */
export function locate(map: TextMap, offset: number, isEnd: boolean): [Text, number] | null {
  const { slices } = map;
  let lo = 0;
  let hi = slices.length - 1;
  let i = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (slices[mid].start <= offset) {
      i = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (i < 0) return null;
  if (isEnd && i > 0 && slices[i].start === offset) {
    const prev = slices[i - 1];
    if (prev.start + prev.node.data.length === offset) i--;
  }
  const { node, start } = slices[i];
  const local = offset - start;
  return local < node.data.length || (isEnd && local === node.data.length) ? [node, local] : null;
}

/** (node, local offset) -> text offset, for caret positions inside mapped Text nodes. */
export function offsetOf(map: TextMap, node: Node, local: number): number | null {
  const slice = map.slices.find((s) => s.node === node);
  return slice ? slice.start + Math.min(local, slice.node.data.length) : null;
}
