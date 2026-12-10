// Google Docs, MAIN world, document_start. Experimental.
// 1) Sets window._docs_annotate_canvas_by_ext as early as possible (Docs reads it while booting its canvas).
// 2) Answers the ISOLATED bridge with the document's accessible text.
// No innerHTML/eval anywhere: Docs enforces Trusted Types.
import { BRIDGE_SOURCE, EXT_ID_ATTR, GDOCS_ORIGIN, MAX_DOC_CHARS, readBridgeMessage, type BridgeMessage } from './gdocs-protocol';

interface AnnotatedText {
  getText?(): string;
}

declare global {
  interface Window {
    _docs_annotate_canvas_by_ext?: string;
    _docs_annotate_getAnnotatedText?: (extensionId: string) => Promise<AnnotatedText> | AnnotatedText;
  }
}

const root = document.documentElement;

function setExtensionId(id: string): void {
  if (!window._docs_annotate_canvas_by_ext) window._docs_annotate_canvas_by_ext = id;
}

// The bridge may run before or after this script: read the attribute now or wait for it.
const initialId = root.getAttribute(EXT_ID_ATTR);
if (initialId) {
  setExtensionId(initialId);
} else {
  const observer = new MutationObserver(() => {
    const id = root.getAttribute(EXT_ID_ATTR);
    if (!id) return;
    setExtensionId(id);
    observer.disconnect();
  });
  observer.observe(root, { attributes: true, attributeFilter: [EXT_ID_ATTR] });
}

const clean = (s: string) => s.replace(/\u200b/g, '').replace(/[ \t]+\n/g, '\n').trim();

/** Document text, from the most to the least reliable source. */
async function extractText(): Promise<string> {
  // a) Docs annotate API (only answers when Docs enabled annotated canvas for this extension id).
  const id = window._docs_annotate_canvas_by_ext;
  if (id && typeof window._docs_annotate_getAnnotatedText === 'function') {
    try {
      const annotated = await window._docs_annotate_getAnnotatedText(id);
      const text = annotated?.getText?.();
      if (text?.trim()) return clean(text);
    } catch {
      // not available for this extension id
    }
  }
  // b) Accessible nodes: annotated canvas tiles label their text; older DOM rendering keeps it in the page.
  const labels = Array.from(document.querySelectorAll('.kix-canvas-tile-content [aria-label]'), (n) => n.getAttribute('aria-label') ?? '');
  if (labels.some((l) => l.trim())) return clean(labels.join(' '));
  const pages = Array.from(document.querySelectorAll<HTMLElement>('.kix-page-paginated'), (p) => p.innerText).join('\n');
  if (pages.trim()) return clean(pages);
  // c) Current selection: Docs mirrors it in its hidden text-event iframe.
  const frame = document.querySelector<HTMLIFrameElement>('.docs-texteventtarget-iframe');
  const selected = frame?.contentDocument?.body?.innerText ?? '';
  if (selected.trim()) return clean(selected);
  throw new Error('Não foi possível ler o texto deste documento. Selecione o texto (Ctrl+A) ou ative o suporte a leitor de tela do Docs e tente de novo.');
}

function reply(message: Omit<Extract<BridgeMessage, { to: 'isolated' }>, 'source' | 'to' | 'type'>): void {
  window.postMessage({ source: BRIDGE_SOURCE, to: 'isolated', type: 'extract-result', ...message }, GDOCS_ORIGIN);
}

window.addEventListener('message', (event) => {
  const msg = readBridgeMessage(event, window, 'main');
  if (!msg) return;
  extractText().then(
    (text) => reply({ id: msg.id, ok: true, text: text.slice(0, MAX_DOC_CHARS) }),
    (e: unknown) => reply({ id: msg.id, ok: false, error: e instanceof Error ? e.message : String(e) }),
  );
});
