// Tiny classic content script injected in every frame. It does nothing until a checkable editor gets
// focus (or a selection check arrives), then imports the full engine from the extension package.
import { CHECK_SELECTION_MSG } from '../shared/constants';
import { deepActiveElement, findEditor } from '../shared/dom';

interface Engine {
  start(editor: HTMLElement): Promise<void>;
  checkSelection(text: string): Promise<void>;
}

let engine: Promise<Engine> | null = null;
const load = () => (engine ??= import(/* @vite-ignore */ chrome.runtime.getURL('content-engine.js')) as Promise<Engine>);
const warn = (e: unknown) => console.warn('[OmniSpell] failed to load engine', e);

function onFocus(): void {
  const editor = findEditor(deepActiveElement());
  if (!editor || !chrome.runtime?.id) return;
  document.removeEventListener('focusin', onFocus, true); // from now on the engine tracks focus itself
  load().then((e) => e.start(editor)).catch(warn);
}

document.addEventListener('focusin', onFocus, true);
onFocus();

// Side panel fallback: the service worker asks this frame to show the selection check in a modal.
chrome.runtime.onMessage.addListener((msg: { type?: string; text?: string }) => {
  if (msg?.type === CHECK_SELECTION_MSG && msg.text) load().then((e) => e.checkSelection(msg.text!)).catch(warn);
});
