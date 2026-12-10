// Tiny classic content script injected in every frame. It does nothing until a checkable editor gets
// focus, then imports the full engine (React UI, highlighter, adapters) from the extension package.
import { deepActiveElement, findEditor } from '../shared/dom';

let loading = false;

function onFocus(): void {
  const editor = findEditor(deepActiveElement());
  if (!editor || loading || !chrome.runtime?.id) return;
  loading = true;
  document.removeEventListener('focusin', onFocus, true);
  import(/* @vite-ignore */ chrome.runtime.getURL('content-engine.js'))
    .then((engine: { start(editor: HTMLElement): void }) => engine.start(editor))
    .catch((e) => console.warn('[spellcheck] failed to load engine', e));
}

document.addEventListener('focusin', onFocus, true);
onFocus();
