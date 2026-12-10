import type { Match } from '../shared/types';

/** A grammar/spelling engine. Offsets in returned matches are relative to `text`. */
export interface GrammarProvider {
  readonly name: string;
  /** language: a LanguageTool code ("pt-BR", "de-DE"...) or "auto". */
  check(text: string, language: string, signal: AbortSignal): Promise<Match[]>;
}
