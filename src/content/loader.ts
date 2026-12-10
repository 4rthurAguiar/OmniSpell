// Tiny classic content script injected in every frame. It does nothing until a checkable editor gets
// focus (or a selection check arrives), then imports the full engine from the extension package.
import { APPLY_REWRITE_MSG, CHECK_SELECTION_MSG } from '../shared/constants';
import { deepActiveElement, findEditor } from '../shared/dom';
import type { ApplyRewriteMessage } from '../shared/types';

interface Engine {
  start(editor: HTMLElement): Promise<void>;
  checkSelection(text: string): Promise<void>;
  applyRewriteMessage(msg: ApplyRewriteMessage): Promise<{ ok: boolean; error?: string }>;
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

// Google Docs draws text on a canvas and has its own scripts (gdocs-main/gdocs-bridge): stay out of it.
const inGoogleDocs = [location.origin, ...Array.from(location.ancestorOrigins ?? [])].includes('https://docs.google.com');

if (!inGoogleDocs) {
  document.addEventListener('focusin', onFocus, true);
  onFocus();

  chrome.runtime.onMessage.addListener((msg: { type?: string; text?: string } | ApplyRewriteMessage, _sender, sendResponse) => {
    // Side panel fallback: the service worker asks this frame to show the selection check in a modal.
    if (msg?.type === CHECK_SELECTION_MSG && msg.text) load().then((e) => e.checkSelection(msg.text!)).catch(warn);
    if (msg?.type === APPLY_REWRITE_MSG) {
      load()
        .then((e) => e.applyRewriteMessage(msg as ApplyRewriteMessage))
        .then(sendResponse, (e) => sendResponse({ ok: false, error: String(e) }));
      return true; // async response
    }
    return false;
  });
}
