// DOM helpers shared by the tiny loader and the content engine. Keep this file dependency-free.

export type TextField = HTMLTextAreaElement | HTMLInputElement;

const TEXT_INPUT_TYPES = new Set(['text', 'search']);
const SENSITIVE_AUTOCOMPLETE = /(cc-|one-time-code|password)/i;
const MIN_WIDTH = 40;
const MIN_HEIGHT = 14;

/** document.activeElement, descending into open shadow roots. */
export function deepActiveElement(doc: Document = document): Element | null {
  let el = doc.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

export function isTextField(el: Element): el is TextField {
  return el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement;
}

function isCheckableField(el: TextField): boolean {
  if (el.disabled || el.readOnly) return false;
  if (el instanceof HTMLInputElement && !TEXT_INPUT_TYPES.has(el.type)) return false;
  if (el.getAttribute('spellcheck') === 'false') return false;
  if (SENSITIVE_AUTOCOMPLETE.test(el.getAttribute('autocomplete') ?? '')) return false;
  return el.offsetWidth >= MIN_WIDTH && el.offsetHeight >= MIN_HEIGHT;
}

/** Returns the checkable editor for a focused element (the editing host for contenteditable), or null. */
export function findEditor(target: Element | null): HTMLElement | null {
  if (!target) return null;
  if (isTextField(target)) return isCheckableField(target) ? target : null;
  if (!(target instanceof HTMLElement) || !target.isContentEditable) return null;
  let host = target;
  while (host.parentElement?.isContentEditable) host = host.parentElement;
  return host.getAttribute('spellcheck') === 'false' ? null : host;
}
