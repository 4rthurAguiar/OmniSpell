// Google Docs, ISOLATED world, document_start. Hands the extension id to the MAIN-world script and relays
// "extract the document text" requests from the service worker to it.
import { GDOCS_EXTRACT_MSG } from '../shared/constants';
import { BRIDGE_SOURCE, EXT_ID_ATTR, GDOCS_ORIGIN, readBridgeMessage, type BridgeMessage } from './gdocs-protocol';

const TIMEOUT_MS = 5000;
type Result = Extract<BridgeMessage, { to: 'isolated' }>;

document.documentElement.setAttribute(EXT_ID_ATTR, chrome.runtime.id);

// Only replies to ids we generated are accepted, so a page script cannot inject arbitrary results.
const pending = new Map<string, (result: Result) => void>();

window.addEventListener('message', (event) => {
  const msg = readBridgeMessage(event, window, 'isolated');
  if (msg?.type !== 'extract-result') return;
  pending.get(msg.id)?.(msg);
  pending.delete(msg.id);
});

chrome.runtime.onMessage.addListener((msg: { type?: string }, _sender, sendResponse) => {
  if (msg?.type !== GDOCS_EXTRACT_MSG) return false;
  const id = crypto.randomUUID();
  const timer = setTimeout(() => {
    pending.delete(id);
    sendResponse({ ok: false, error: 'O Google Docs não respondeu. Recarregue a página e tente de novo.' });
  }, TIMEOUT_MS);
  pending.set(id, (r) => {
    clearTimeout(timer);
    sendResponse(r.ok ? { ok: true, text: r.text ?? '' } : { ok: false, error: r.error ?? 'Erro desconhecido.' });
  });
  window.postMessage({ source: BRIDGE_SOURCE, to: 'main', type: 'extract', id } satisfies BridgeMessage, GDOCS_ORIGIN);
  return true; // async response
});
