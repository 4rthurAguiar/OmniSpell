export type Category = 'spelling' | 'grammar' | 'style';
export type Language = 'auto' | 'pt-BR' | 'en-US' | 'es' | 'fr';

/** One issue found in a text, offsets in UTF-16 code units relative to the checked text. */
export interface Match {
  id: string;
  offset: number;
  length: number;
  message: string;
  shortMessage: string;
  replacements: string[];
  category: Category;
  ruleId: string;
}

export interface Settings {
  enabled: boolean;
  language: Language;
  disabledDomains: string[];
  dictionary: string[];
  ignoredRules: string[];
  /** Empty = default public LanguageTool endpoint. */
  apiUrl: string;
  debounceMs: number;
  /** Detect the language on-device (service worker) when language is "auto". */
  localLanguageDetection: boolean;
}

export interface CheckRequest {
  type: 'check';
  editorId: string;
  revision: number;
  text: string;
}

export type CheckResponse =
  | { ok: true; revision: number; matches: Match[] }
  | { ok: false; revision: number; aborted: boolean; error: string };

// ---------- Phase 3: AI rewrite ----------

export type RewriteMode = 'formal' | 'concise' | 'fluent' | 'simple';
export type RewritePreset = 'ollama' | 'groq' | 'openrouter-free' | 'gemini-free';

/** Stored in chrome.storage.local under REWRITE_CONFIG_KEY. Empty url/model = the preset's defaults. */
export interface RewriteConfig {
  preset: RewritePreset;
  url: string;
  model: string;
  apiKey: string;
}

/** Sent over the rewrite port (chrome.runtime.connect) to the service worker. */
export type RewriteStreamRequest = { type: 'start'; text: string; mode: RewriteMode; config?: RewriteConfig };
/** Sent back by the service worker over the same port. */
export type RewriteStreamEvent = { type: 'chunk'; delta: string } | { type: 'done' } | { type: 'error'; message: string };

/** Where a side panel request came from, so "Aplicar no campo" can write the result back. */
export interface PanelSource {
  tabId: number;
  frameId: number;
  editable: boolean;
  editorId?: string;
  offset?: number;
}

/** What the side panel should show (chrome.storage.session, SELECTION_KEY). */
export interface PanelRequest {
  text: string;
  at: number;
  mode?: 'check' | 'rewrite';
  source?: PanelSource;
  error?: string;
  /** Text still being collected (e.g. reading a Google Docs document). */
  loading?: boolean;
}

/** Content script message: replace `original` with `text` in the source editor. */
export interface ApplyRewriteMessage {
  type: 'omnispell:apply-rewrite';
  original: string;
  text: string;
  editorId?: string;
  offset?: number;
}
