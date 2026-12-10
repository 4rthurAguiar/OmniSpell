import { DEFAULT_API_URL } from '../shared/constants';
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

const MENU_TOGGLE_SITE = 'toggle-site';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: MENU_TOGGLE_SITE, title: 'Ativar/desativar a correção neste site', contexts: ['action', 'editable'] });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const url = tab?.url ?? info.pageUrl;
  if (info.menuItemId !== MENU_TOGGLE_SITE || !url) return;
  const host = new URL(url).hostname;
  if (!host) return;
  const { disabledDomains } = await getSettings();
  await toggleInList('disabledDomains', host, !disabledDomains.includes(host));
});
