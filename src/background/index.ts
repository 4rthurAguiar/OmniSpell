import {
  CHECK_SELECTION_MSG,
  CLOSE_SIDEPANEL_MSG,
  DEFAULT_API_URL,
  GDOCS_CHECK_MSG,
  GDOCS_EXTRACT_MSG,
  OPEN_REWRITE_MSG,
  REWRITE_PORT,
  SELECTION_KEY,
} from '../shared/constants';
import { getRewriteConfig, getSettings, toggleInList } from '../shared/storage';
import type { CheckRequest, CheckResponse, PanelRequest, PanelSource, RewriteStreamEvent, RewriteStreamRequest } from '../shared/types';
import { LanguageToolProvider } from '../providers/languagetool';
import { createRewriteProvider, rewriteConfigProblem } from '../providers/rewrite/presets';
import { applyUserFilters } from '../shared/text';
import { checkText } from './checker';
import { routePortalMessage } from '../content/portal';

// ---------- grammar check (one in-flight check per editor: a newer request aborts the older one) ----------

const inflight = new Map<string, AbortController>();

async function handleCheck(req: CheckRequest): Promise<CheckResponse> {
  inflight.get(req.editorId)?.abort();
  const controller = new AbortController();
  inflight.set(req.editorId, controller);
  try {
    const settings = await getSettings();
    const provider = new LanguageToolProvider(settings.apiUrl.trim() || DEFAULT_API_URL);
    const matches = await checkText(provider, req.text, { language: settings.language, localDetection: settings.localLanguageDetection }, controller.signal);
    return { ok: true, revision: req.revision, matches: applyUserFilters(matches, req.text, settings) };
  } catch (e) {
    return { ok: false, revision: req.revision, aborted: controller.signal.aborted, error: errorText(e) };
  } finally {
    if (inflight.get(req.editorId) === controller) inflight.delete(req.editorId);
  }
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------- side panel ----------

let lastSidePanelOpenedAt = 0;
/** A page click right after opening the panel (the click that opened it) must not close it. */
const CLOSE_GRACE_MS = 450;

/**
 * Shows a request in the side panel. sidePanel.open needs the user gesture, so it is called before any
 * await; without the API (or if it fails) the panel page opens in a small window instead.
 */
function openPanel(windowId: number | undefined, request: PanelRequest | Promise<PanelRequest>): void {
  lastSidePanelOpenedAt = Date.now();
  const opened = typeof chrome.sidePanel?.open === 'function' && windowId !== undefined ? chrome.sidePanel.open({ windowId }) : Promise.reject();
  opened.catch(() => chrome.windows.create({ url: chrome.runtime.getURL('sidepanel/index.html'), type: 'popup', width: 440, height: 720 }));
  if (request instanceof Promise) void chrome.storage.session.set({ [SELECTION_KEY]: { text: '', at: Date.now(), loading: true } satisfies PanelRequest });
  Promise.resolve(request).then((r) => chrome.storage.session.set({ [SELECTION_KEY]: r }));
}

/** Asks the Google Docs bridge content script for the document text. */
async function gdocsRequest(tabId: number): Promise<PanelRequest> {
  const base = { at: Date.now(), mode: 'check' as const, source: { tabId, frameId: 0, editable: false } };
  try {
    const res: { ok: boolean; text?: string; error?: string } | undefined = await chrome.tabs.sendMessage(tabId, { type: GDOCS_EXTRACT_MSG }, { frameId: 0 });
    if (res?.ok && res.text?.trim()) return { ...base, text: res.text };
    return { ...base, text: '', error: res?.error ?? 'O documento está vazio.' };
  } catch {
    return { ...base, text: '', error: 'O OmniSpell ainda não está ativo nesta aba do Google Docs: recarregue a página.' };
  }
}

// ---------- AI rewrite stream (persistent port; abort when the UI disconnects) ----------

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== REWRITE_PORT) return;
  let controller: AbortController | null = null;
  const send = (event: RewriteStreamEvent) => {
    try {
      port.postMessage(event);
    } catch {
      controller?.abort(); // port already closed
    }
  };
  port.onDisconnect.addListener(() => controller?.abort());
  port.onMessage.addListener(async (msg: RewriteStreamRequest) => {
    if (msg?.type !== 'start') return;
    controller?.abort();
    const current = (controller = new AbortController());
    try {
      const config = msg.config ?? (await getRewriteConfig());
      const problem = rewriteConfigProblem(config);
      if (problem) return send({ type: 'error', message: problem });
      for await (const delta of createRewriteProvider(config).rewrite(msg.text, msg.mode, current.signal)) {
        send({ type: 'chunk', delta });
      }
      if (!current.signal.aborted) send({ type: 'done' });
    } catch (e) {
      if (!current.signal.aborted) {
        const message = e instanceof TypeError ? `Não foi possível conectar ao provedor (${e.message}). Verifique a URL e a permissão de acesso.` : errorText(e);
        send({ type: 'error', message });
      }
    }
  });
});

// ---------- messages ----------

type OpenRewriteMessage = { type: typeof OPEN_REWRITE_MSG; text: string; editorId?: string; offset?: number };
type GdocsCheckMessage = { type: typeof GDOCS_CHECK_MSG; tabId: number };
type CloseSidePanelMessage = { type: typeof CLOSE_SIDEPANEL_MSG };

chrome.runtime.onMessage.addListener((msg: CheckRequest | OpenRewriteMessage | GdocsCheckMessage | CloseSidePanelMessage, sender, sendResponse) => {
  // Card/summary of an editor inside an iframe, drawn by the top window (and the actions taken there).
  const routed = routePortalMessage(msg, sender, (tabId, m, frameId) => chrome.tabs.sendMessage(tabId, m, { frameId }));
  if (routed) {
    routed.then(sendResponse);
    return true;
  }
  if (msg?.type === CLOSE_SIDEPANEL_MSG && sender.tab) {
    // Relay to the side panel (the worker's own sendMessage reaches extension pages, not itself).
    if (Date.now() - lastSidePanelOpenedAt > CLOSE_GRACE_MS) {
      chrome.runtime.sendMessage({ type: CLOSE_SIDEPANEL_MSG, windowId: sender.tab.windowId }).catch(() => {});
    }
    return false;
  }
  if (msg?.type === 'check') {
    handleCheck(msg).then(sendResponse);
    return true; // async response
  }
  if (msg?.type === OPEN_REWRITE_MSG && sender.tab?.id !== undefined) {
    // From the in-page card/summary ("Reformular com IA").
    const source: PanelSource = { tabId: sender.tab.id, frameId: sender.frameId ?? 0, editable: true, editorId: msg.editorId, offset: msg.offset };
    openPanel(sender.tab.windowId, { text: msg.text, at: Date.now(), mode: 'rewrite', source });
  }
  if (msg?.type === GDOCS_CHECK_MSG) {
    lastSidePanelOpenedAt = Date.now();
    // From the popup, which already opened the side panel (it holds the user gesture).
    void gdocsRequest(msg.tabId).then((r) => chrome.storage.session.set({ [SELECTION_KEY]: r }));
  }
  return false;
});

// ---------- context menus ----------

const MENU_CHECK_SELECTION = 'check-selection';
const MENU_REWRITE_SELECTION = 'rewrite-selection';
const MENU_GDOCS_CHECK = 'gdocs-check';
const MENU_TOGGLE_SITE = 'toggle-site';
const GDOCS_PATTERN = 'https://docs.google.com/document/*';

chrome.runtime.onInstalled.addListener(() => {
  // removeAll first: onInstalled also runs on updates, when the items already exist.
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU_CHECK_SELECTION, title: 'Verificar texto selecionado', contexts: ['selection'] });
    chrome.contextMenus.create({ id: MENU_REWRITE_SELECTION, title: 'Reformular com IA', contexts: ['selection'] });
    chrome.contextMenus.create({ id: MENU_GDOCS_CHECK, title: 'OmniSpell: verificar este documento (Google Docs)', contexts: ['page'], documentUrlPatterns: [GDOCS_PATTERN] });
    chrome.contextMenus.create({ id: MENU_TOGGLE_SITE, title: 'Ativar/desativar o OmniSpell neste site', contexts: ['action', 'editable'] });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const text = info.selectionText?.trim() ?? '';
  const tabId = tab?.id;
  if (info.menuItemId === MENU_CHECK_SELECTION && text && tabId !== undefined) {
    if (!chrome.sidePanel?.open) {
      // Phase 2 fallback: in-page modal.
      chrome.tabs.sendMessage(tabId, { type: CHECK_SELECTION_MSG, text }, { frameId: info.frameId ?? 0 }).catch(() => {});
      return;
    }
    openPanel(tab?.windowId, { text, at: Date.now(), mode: 'check' });
  } else if (info.menuItemId === MENU_REWRITE_SELECTION && text && tabId !== undefined) {
    const source: PanelSource = { tabId, frameId: info.frameId ?? 0, editable: !!info.editable };
    openPanel(tab?.windowId, { text, at: Date.now(), mode: 'rewrite', source });
  } else if (info.menuItemId === MENU_GDOCS_CHECK && tabId !== undefined) {
    openPanel(tab?.windowId, gdocsRequest(tabId));
  } else if (info.menuItemId === MENU_TOGGLE_SITE) {
    const url = tab?.url ?? info.pageUrl;
    const host = url ? new URL(url).hostname : '';
    if (!host) return;
    const { disabledDomains } = await getSettings();
    await toggleInList('disabledDomains', host, !disabledDomains.includes(host));
  }
});
