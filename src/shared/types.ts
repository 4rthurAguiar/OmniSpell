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
