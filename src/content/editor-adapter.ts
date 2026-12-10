import { isTextField, type TextField } from '../shared/dom';

/** Reads text from an editor and applies replacements in a way frameworks (React etc.) notice. */
export interface EditorAdapter {
  readonly el: HTMLElement;
  getText(): string;
  replace(offset: number, length: number, text: string): void;
}

export class TextFieldAdapter implements EditorAdapter {
  readonly el: TextField;

  constructor(el: TextField) {
    this.el = el;
  }

  getText(): string {
    return this.el.value;
  }

  replace(offset: number, length: number, text: string): void {
    const el = this.el;
    const value = el.value;
    if (offset + length > value.length) return;
    const delta = text.length - length;
    const end = offset + length;
    const keep = (p: number | null) => (p === null ? null : p >= end ? p + delta : p > offset ? offset + text.length : p);
    const [selStart, selEnd] = [keep(el.selectionStart), keep(el.selectionEnd)];

    // React tracks `value` on the instance; calling the native prototype setter makes it see the change.
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setValue = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
    el.focus();
    setValue.call(el, value.slice(0, offset) + text + value.slice(end));
    if (selStart !== null && selEnd !== null) el.setSelectionRange(selStart, selEnd);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText', data: text }));
  }
}

const BLOCK_TAGS = /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|DD|DIV|DL|DT|FIGCAPTION|FIGURE|FOOTER|H[1-6]|HEADER|HR|LI|MAIN|NAV|OL|P|PRE|SECTION|TABLE|TD|TH|TR|UL)$/;

export class ContentEditableAdapter implements EditorAdapter {
  readonly el: HTMLElement;
  private nodes: { node: Text; start: number }[] = [];

  constructor(el: HTMLElement) {
    this.el = el;
  }

  /** Concatenated text of the editor; block elements and <br> become "\n" so sentences do not merge. */
  getText(): string {
    const nodes: { node: Text; start: number }[] = [];
    let text = '';
    const walker = this.el.ownerDocument.createTreeWalker(this.el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n instanceof Text) {
        nodes.push({ node: n, start: text.length });
        text += n.data;
      } else if (n.nodeName === 'BR') {
        text += '\n';
      } else if (BLOCK_TAGS.test(n.nodeName) && text && !text.endsWith('\n')) {
        text += '\n';
      }
    }
    this.nodes = nodes;
    return text;
  }

  /** Maps a text offset to a (Text node, local offset) position using the map built by getText(). */
  private locate(offset: number, isEnd: boolean): [Text, number] | null {
    for (const { node, start } of this.nodes) {
      const end = start + node.data.length;
      if (offset >= start && (isEnd ? offset <= end : offset < end)) return [node, offset - start];
    }
    return null;
  }

  rangeFor(offset: number, length: number): Range | null {
    const from = this.locate(offset, false);
    const to = this.locate(offset + length, true);
    if (!from || !to || !from[0].isConnected || !to[0].isConnected) return null;
    const range = this.el.ownerDocument.createRange();
    range.setStart(...from);
    range.setEnd(...to);
    return range;
  }

  replace(offset: number, length: number, text: string): void {
    this.getText(); // refresh the offset map
    const range = this.rangeFor(offset, length);
    if (!range) return;
    const doc = this.el.ownerDocument;
    this.el.focus();
    const selection = doc.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    // execCommand keeps the native undo stack (Ctrl+Z) and is understood by most rich editors.
    if (!doc.execCommand('insertText', false, text)) {
      range.deleteContents();
      range.insertNode(doc.createTextNode(text));
      this.el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText', data: text }));
    }
  }
}

export function createAdapter(el: HTMLElement): EditorAdapter {
  return isTextField(el) ? new TextFieldAdapter(el) : new ContentEditableAdapter(el);
}
