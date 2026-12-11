import type { Category, Language, RewriteMode, Settings } from './types';

export const DEFAULT_API_URL = 'https://api.languagetool.org/v2/check';
export const MAX_SENTENCES_PER_BATCH = 4;
export const SENTENCE_CACHE_SIZE = 1000;
export const HOVER_DELAY_MS = 250;

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  language: 'auto',
  disabledDomains: [],
  dictionary: [],
  ignoredRules: [],
  apiUrl: '',
  debounceMs: 600,
  localLanguageDetection: true,
};

export const LANGUAGES: { value: Language; label: string }[] = [
  { value: 'auto', label: 'Detectar automaticamente' },
  { value: 'pt-BR', label: 'Português (Brasil)' },
  { value: 'en-US', label: 'English (US)' },
  { value: 'es', label: 'Español' },
  { value: 'fr', label: 'Français' },
];

export const CATEGORY_LABELS: Record<Category, string> = {
  spelling: 'Ortografia',
  grammar: 'Gramática',
  style: 'Estilo',
};

/** Message sent to a tab's content script to show the selection check in an in-page modal. */
export const CHECK_SELECTION_MSG = 'omnispell:check-selection';
/** chrome.storage.session key holding the text the side panel should check. */
export const SELECTION_KEY = 'selectionCheck';

/** Port name for streaming AI rewrites between extension UI and the service worker. */
export const REWRITE_PORT = 'omnispell-rewrite-stream';
/** chrome.storage.local key of the rewrite provider config (kept out of Settings: content scripts never read it). */
export const REWRITE_CONFIG_KEY = 'rewriteConfig';
/** Content script -> service worker: open the side panel in rewrite mode for this text. */
export const OPEN_REWRITE_MSG = 'omnispell:open-rewrite';
/** Side panel -> content script: apply a rewrite in the source editor. */
export const APPLY_REWRITE_MSG = 'omnispell:apply-rewrite';
/** Service worker -> Google Docs bridge: extract the document text. */
export const GDOCS_EXTRACT_MSG = 'omnispell:gdocs-extract';
/** Popup -> service worker: extract the Google Docs text of a tab into the side panel. */
export const GDOCS_CHECK_MSG = 'omnispell:gdocs-check';
/** Content script -> worker -> side panel: the user clicked in the page, outside the OmniSpell UI. */
export const CLOSE_SIDEPANEL_MSG = 'close-sidepanel';
/** Content script -> side panel: the click was inside the OmniSpell UI (e.g. "Reformular com IA"), keep it open. */
export const KEEP_SIDEPANEL_MSG = 'keep-sidepanel';

export const REWRITE_MODES: { value: RewriteMode; label: string }[] = [
  { value: 'formal', label: 'Formal' },
  { value: 'concise', label: 'Conciso' },
  { value: 'fluent', label: 'Fluente' },
  { value: 'simple', label: 'Simples' },
];
