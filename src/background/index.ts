import { CHECK_SELECTION_MSG, DEFAULT_API_URL, SELECTION_KEY } from '../shared/constants';
import { getSettings, toggleInList } from '../shared/storage';
import type { CheckRequest, CheckResponse } from '../shared/types';
import { LanguageToolProvider } from '../providers/languagetool';
import { applyUserFilters } from '../shared/text';
import { checkText } from './checker';

// One in-flight check per editor: a newer request aborts the older one.
const inflight = new Map<string, AbortController>();

async function handleCheck(req: CheckRequest): Promise<CheckResponse> {
  inflight.get(req.editorId)?.abort();
  const controller = new AbortController();
  inflight.set(req.editorId, controller);
  try {
    const settings = await getSettings();
    const provider = new LanguageToolProvider(settings.apiUrl.trim() || DEFAULT_API_URL);
    const matches = await checkText(provider, req.text, settings.language, controller.signal);
    return { ok: true, revision: req.revision, matches: applyUserFilters(matches, req.text, settings) };
  } catch (e) {
    return { ok: false, revision: req.revision, aborted: controller.signal.aborted, error: e instanceof Error ? e.message : String(e) };
  } finally {
    if (inflight.get(req.editorId) === controller) inflight.delete(req.editorId);
  }
}

chrome.runtime.onMessage.addListener((msg: CheckRequest, _sender, sendResponse) => {
  if (msg?.type !== 'check') return false;
  handleCheck(msg).then(sendResponse);
  return true; // async response
});

const MENU_CHECK_SELECTION = 'check-selection';
const MENU_TOGGLE_SITE = 'toggle-site';

chrome.runtime.onInstalled.addListener(() => {
  // removeAll first: onInstalled also runs on updates, when the items already exist.
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU_CHECK_SELECTION, title: 'Verificar texto selecionado', contexts: ['selection'] });
    chrome.contextMenus.create({ id: MENU_TOGGLE_SITE, title: 'Ativar/desativar o OmniSpell neste site', contexts: ['action', 'editable'] });
  });
});

function checkSelection(info: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab): void {
  const text = info.selectionText?.trim();
  if (!text || tab?.id === undefined) return;
  const showModal = () =>
    chrome.tabs.sendMessage(tab.id!, { type: CHECK_SELECTION_MSG, text }, { frameId: info.frameId ?? 0 }).catch(() => {});
  if (!chrome.sidePanel?.open) return void showModal();
  // sidePanel.open needs the user gesture: call it right away, without awaiting anything before it.
  void chrome.storage.session.set({ [SELECTION_KEY]: { text, at: Date.now() } });
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(showModal);
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === MENU_CHECK_SELECTION) return checkSelection(info, tab);
  const url = tab?.url ?? info.pageUrl;
  if (info.menuItemId !== MENU_TOGGLE_SITE || !url) return;
  const host = new URL(url).hostname;
  if (!host) return;
  const { disabledDomains } = await getSettings();
  await toggleInList('disabledDomains', host, !disabledDomains.includes(host));
});
