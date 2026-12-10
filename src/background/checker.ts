import { MAX_SENTENCES_PER_BATCH, SENTENCE_CACHE_SIZE } from '../shared/constants';
import { chunk, segmentSentences } from '../shared/text';
import type { Language, Match } from '../shared/types';
import type { GrammarProvider } from '../providers/types';
import { LRU } from './lru';

// Matches per sentence, offsets relative to the sentence. Key: language + sentence text.
const cache = new LRU<Match[]>(SENTENCE_CACHE_SIZE);
const keyOf = (language: Language, sentence: string) => `${language}\u0000${sentence}`;

/** Checks only sentences not in the cache, in batches of up to 4, and returns matches for the whole text. */
export async function checkText(provider: GrammarProvider, text: string, language: Language, signal: AbortSignal): Promise<Match[]> {
  const sentences = segmentSentences(text, language === 'auto' ? undefined : language).filter((s) => s.text.trim());
  const pending = sentences.filter((s) => !cache.get(keyOf(language, s.text)));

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
      const own = found.filter((m) => m.offset >= lo && m.offset < hi).map((m) => ({ ...m, offset: m.offset - lo }));
      cache.set(keyOf(language, s.text), own);
    });
  }

  return sentences.flatMap((s) =>
    (cache.get(keyOf(language, s.text)) ?? []).map((m) => {
      const offset = m.offset + s.start;
      return { ...m, offset, id: `${m.ruleId}:${offset}` };
    }),
  );
}
