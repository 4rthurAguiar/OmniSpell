// Pure text helpers shared by the service worker, the content engine and the tests (type-only imports).
import type { Match, Settings } from './types.ts';

export interface Sentence {
  text: string;
  start: number;
}

/** Splits text into sentences with the native Intl.Segmenter; each keeps its trailing whitespace. */
export function segmentSentences(text: string, locale?: string): Sentence[] {
  const segmenter = new Intl.Segmenter(locale, { granularity: 'sentence' });
  return Array.from(segmenter.segment(text), (s) => ({ text: s.segment, start: s.index }));
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Keeps offset-based ranges valid after `prev` became `next`: ranges before the edited region stay,
 * ranges after it shift by the length delta, ranges touching it are dropped.
 */
export function rebase<T extends { offset: number; length: number }>(items: T[], prev: string, next: string): T[] {
  if (prev === next) return items;
  let start = 0;
  const max = Math.min(prev.length, next.length);
  while (start < max && prev[start] === next[start]) start++;
  let suffix = 0;
  while (suffix < max - start && prev[prev.length - 1 - suffix] === next[next.length - 1 - suffix]) suffix++;
  const oldEnd = prev.length - suffix;
  const delta = next.length - prev.length;
  return items.flatMap((m) =>
    m.offset + m.length < start ? [m] : m.offset > oldEnd ? [{ ...m, offset: m.offset + delta }] : [],
  );
}

/** Indexes of non-overlapping ranges, from the highest offset to the lowest (safe order for "fix all"). */
export function fixAllOrder<T extends { offset: number; length: number }>(items: T[]): T[] {
  const sorted = [...items].sort((a, b) => b.offset - a.offset);
  let limit = Infinity;
  return sorted.filter((m) => {
    if (m.offset + m.length > limit) return false;
    limit = m.offset;
    return true;
  });
}

/** Drops matches of ignored rules and spelling matches of words in the personal dictionary. */
export function applyUserFilters(matches: Match[], text: string, settings: Pick<Settings, 'dictionary' | 'ignoredRules'>): Match[] {
  const rules = new Set(settings.ignoredRules);
  const words = new Set(settings.dictionary.map((w) => w.toLowerCase()));
  return matches.filter(
    (m) =>
      !rules.has(m.ruleId) &&
      !(m.category === 'spelling' && words.has(text.slice(m.offset, m.offset + m.length).toLowerCase())),
  );
}

/** Applies replacements to a string from the highest offset down, skipping overlapping ones. */
export function applyReplacements(text: string, edits: { offset: number; length: number; replacement: string }[]): string {
  return fixAllOrder(edits).reduce((t, e) => t.slice(0, e.offset) + e.replacement + t.slice(e.offset + e.length), text);
}
