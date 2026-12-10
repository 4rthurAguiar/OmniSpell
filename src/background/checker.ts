import { MAX_SENTENCES_PER_BATCH, SENTENCE_CACHE_SIZE } from '../shared/constants.ts';
import { findProtectedRanges, maskProtected, overlapsProtected } from '../shared/prefilter.ts';
import { chunk, segmentSentences } from '../shared/text.ts';
import type { Language, Match } from '../shared/types.ts';
import type { GrammarProvider } from '../providers/types.ts';
import { detectLanguage } from './language-detect.ts';
import { LRU } from './lru.ts';

export interface CheckOptions {
  /** User setting: a fixed language or "auto". */
  language: Language;
  /** Detect the language on-device when the setting is "auto". */
  localDetection: boolean;
}

// Matches per sentence, offsets relative to the sentence. Key: effective language + sentence text, so the
// same sentence is reused whether the user picked its language or it was detected.
const cache = new LRU<Match[]>(SENTENCE_CACHE_SIZE);
// Trailing whitespace is ignored so a sentence is reused whether or not something follows it.
const keyOf = (language: string, sentence: string) => `${language}\u0000${sentence.trimEnd()}`;

/**
 * Language sent to LanguageTool for one sentence: the user's choice; else the sentence's detected language;
 * else the whole text's; else "auto" (short, ambiguous or low-confidence text).
 */
export function resolveLanguage(sentence: string, textLanguage: () => string | null, options: CheckOptions): string {
  if (options.language !== 'auto') return options.language;
  if (!options.localDetection) return 'auto';
  return detectLanguage(sentence) ?? textLanguage() ?? 'auto';
}

/**
 * Checks only sentences that are not cached and contain prose, grouped by language in batches of up to 4,
 * and returns matches for the whole text minus those touching URLs, e-mails, code, mentions...
 */
export async function checkText(provider: GrammarProvider, text: string, options: CheckOptions, signal: AbortSignal): Promise<Match[]> {
  const ranges = findProtectedRanges(text);
  const masked = maskProtected(text, ranges);
  let textLanguage: string | null | undefined;
  const wholeText = () => (textLanguage === undefined ? (textLanguage = detectLanguage(masked)) : textLanguage);

  const sentences = segmentSentences(text, options.language === 'auto' ? undefined : options.language).flatMap((s) => {
    const prose = masked.slice(s.start, s.start + s.text.length);
    // Sentences made only of URLs/code/mentions/numbers/punctuation never reach the provider.
    if (!/\p{L}/u.test(prose)) return [];
    const language = resolveLanguage(prose, wholeText, options);
    return [{ ...s, language, key: keyOf(language, s.text) }];
  });

  const byLanguage = new Map<string, typeof sentences>();
  for (const s of sentences) {
    if (cache.get(s.key)) continue;
    byLanguage.set(s.language, [...(byLanguage.get(s.language) ?? []), s]);
  }

  for (const [language, pending] of byLanguage) {
    for (const batch of chunk(pending, MAX_SENTENCES_PER_BATCH)) {
      let joined = '';
      const starts = batch.map((s) => {
        const start = joined.length;
        joined += s.text;
        return start;
      });
      const found = await provider.check(joined, language, signal);
      batch.forEach((s, i) => {
        const lo = starts[i];
        const hi = lo + s.text.length;
        cache.set(s.key, found.filter((m) => m.offset >= lo && m.offset < hi).map((m) => ({ ...m, offset: m.offset - lo })));
      });
    }
  }

  return sentences
    .flatMap((s) =>
      (cache.get(s.key) ?? []).map((m) => {
        const offset = m.offset + s.start;
        return { ...m, offset, id: `${m.ruleId}:${offset}` };
      }),
    )
    .filter((m) => !overlapsProtected(m, ranges));
}
