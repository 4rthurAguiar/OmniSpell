import type { Category, Language, Settings } from './types';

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
