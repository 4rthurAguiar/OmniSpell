import { isTextField, type TextField } from '../shared/dom.ts';
import { buildTextMap, locate, offsetOf, type TextMap } from './text-map.ts';

/** Reads text from an editor and applies replacements in a way frameworks (React etc.) notice. */
export interface EditorAdapter {
  readonly el: HTMLElement;
  getText(): string;
  /** Resolves true when the editor's text shows the replacement afterwards. */
  replace(offset: number, length: number, text: string): Promise<boolean>;
}

export class TextFieldAdapter implements EditorAdapter {
  readonly el: TextField;

  constructor(el: TextField) {
    this.el = el;
  }

  getText(): string {
    return this.el.value;
  }

  async replace(offset: number, length: number, text: string): Promise<boolean> {
    const el = this.el;
    const value = el.value;
    if (offset + length > value.length) return false;
    const delta = text.length - length;
    const end = offset + length;
    const keep = (p: number | null) => (p === null ? null : p >= end ? p + delta : p > offset ? offset + text.length : p);
    const [selStart, selEnd] = [keep(el.selectionStart), keep(el.selectionEnd)];
    const next = value.slice(0, offset) + text + value.slice(end);

    // React tracks `value` on the instance; calling the native prototype setter makes it see the change.
    const win = el.ownerDocument.defaultView!;
    const proto = el instanceof win.HTMLTextAreaElement ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
    const setValue = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
    el.focus();
    setValue.call(el, next);
    if (selStart !== null && selEnd !== null) el.setSelectionRange(selStart, selEnd);
    el.dispatchEvent(new win.InputEvent('input', { bubbles: true, inputType: 'insertReplacementText', data: text }));
    return el.value === next;
  }
}

/** Waits until controlled editors (React, Lexical, Slate...) had a chance to re-render. */
function nextFrame(win: Window): Promise<void> {
  return new Promise((resolve) => (win.requestAnimationFrame ? win.requestAnimationFrame(() => resolve()) : setTimeout(resolve, 16)));
}

// Editors may turn spaces into &nbsp; when inserting text.
const sameText = (a: string, b: string) => a.replace(/ /g, ' ') === b.replace(/ /g, ' ');

export class ContentEditableAdapter implements EditorAdapter {
  readonly el: HTMLElement;
  private map: TextMap = { text: '', slices: [] };

  constructor(el: HTMLElement) {
    this.el = el;
  }

  /** Extracted text (block-aware, hidden content skipped); also refreshes the offset map. */
  getText(): string {
    this.map = buildTextMap(this.el);
    return this.map.text;
  }

  /** Range for a text span, using the map from the last getText(). */
  rangeFor(offset: number, length: number): Range | null {
    const from = locate(this.map, offset, false);
    const to = locate(this.map, offset + length, true);
    if (!from || !to || !from[0].isConnected || !to[0].isConnected) return null;
    const range = this.el.ownerDocument.createRange();
    range.setStart(...from);
    range.setEnd(...to);
    return range;
  }

  /** Text offset of a caret position (e.g. from caretPositionFromPoint), or null outside mapped text. */
  offsetAt(node: Node, local: number): number | null {
    return offsetOf(this.map, node, local);
  }

  private select(offset: number, length: number): Range | null {
    this.getText();
    const range = this.rangeFor(offset, length);
    if (!range) return null;
    this.el.focus({ preventScroll: true });
    const selection = this.el.ownerDocument.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    return range;
  }

  async replace(offset: number, length: number, text: string): Promise<boolean> {
    const doc = this.el.ownerDocument;
    const win = doc.defaultView!;
    const before = this.getText();
    const unchanged = () => this.getText() === before;

    // 1) Native editing command: keeps the undo stack (Ctrl+Z) and most editors observe it.
    if (this.select(offset, length)) {
      try {
        doc.execCommand('insertText', false, text);
      } catch {
        // not available (e.g. non-browser DOM)
      }
    }
    // Some controlled editors revert DOM changes they did not make on their next render.
    if (!unchanged()) await nextFrame(win);

    // 2) Fallback when the content did not change: tell the editor through beforeinput (Lexical, Slate, ...).
    if (unchanged()) {
      const range = this.select(offset, length);
      if (!range) return false;
      this.dispatchReplacement(range, text);
      await nextFrame(win);
    }

    // 3) Post-application check.
    const after = this.getText();
    return after !== before && sameText(after.slice(offset, offset + text.length), text);
  }

  private dispatchReplacement(range: Range, text: string): void {
    const win = this.el.ownerDocument.defaultView!;
    const init: InputEventInit = { inputType: 'insertReplacementText', data: text, bubbles: true, cancelable: true, composed: true };
    // Slate/Lexical read insertReplacementText from dataTransfer and the target from getTargetRanges().
    if (typeof win.DataTransfer === 'function') {
      const dataTransfer = new win.DataTransfer();
      dataTransfer.setData('text/plain', text);
      init.dataTransfer = dataTransfer;
    }
    if (typeof win.StaticRange === 'function') init.targetRanges = [new win.StaticRange(range)];
    if (!this.el.dispatchEvent(new win.InputEvent('beforeinput', init))) return; // the editor applied it itself

    // Nobody handled it: edit the DOM directly and announce it with the matching input event.
    range.deleteContents();
    if (text) range.insertNode(this.el.ownerDocument.createTextNode(text));
    this.el.dispatchEvent(new win.InputEvent('input', { inputType: 'insertReplacementText', data: text, bubbles: true, composed: true }));
  }
}

export function createAdapter(el: HTMLElement): EditorAdapter {
  return isTextField(el) ? new TextFieldAdapter(el) : new ContentEditableAdapter(el);
}
