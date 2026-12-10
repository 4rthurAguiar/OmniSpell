import type { Language, Match } from '../shared/types';

/** A grammar/spelling engine. Offsets in returned matches are relative to `text`. */
export interface GrammarProvider {
  readonly name: string;
  check(text: string, language: Language, signal: AbortSignal): Promise<Match[]>;
}
