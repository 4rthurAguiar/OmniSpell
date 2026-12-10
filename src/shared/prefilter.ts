// Pre-filter: spans of text that are not prose (URLs, e-mails, code, @mentions, #hashtags, file paths,
// code identifiers). Sentences made only of them are never sent to the grammar provider, and provider
// matches touching them are dropped. Dependency-free (used by tests directly).

export type ProtectedKind = 'code-block' | 'code' | 'url' | 'email' | 'mention' | 'hashtag' | 'path' | 'identifier';

export interface ProtectedRange {
  start: number;
  end: number;
  kind: ProtectedKind;
}

const RULES: [ProtectedKind, RegExp][] = [
  ['code-block', /```[\s\S]*?(?:```|$)/g], // fenced block (unterminated: up to the end)
  ['code', /`[^`\n]+`/g],
  ['url', /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi],
  ['email', /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu],
  ['mention', /(?<![\p{L}\p{N}_.@])@[\p{L}\p{N}_][\p{L}\p{N}_.-]*/gu],
  ['hashtag', /(?<![\p{L}\p{N}_&#])#[\p{L}\p{N}_]+/gu],
  ['path', /\b[A-Za-z]:\\[^\s"'<>|?*]*|(?<![\p{L}\p{N}_.\/])(?:~|\.{1,2})?\/[\w.-]+(?:\/[\w.-]+)*\/?/gu],
  // camelCase / PascalCase with an inner capital, and snake_case / SCREAMING_CASE.
  ['identifier', /\b(?:[a-z]+(?:[A-Z][a-z0-9]*)+|[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+|[A-Za-z0-9]+(?:_[A-Za-z0-9]+)+)\b/g],
];

// A URL/mention does not end with sentence punctuation: "veja https://x.com." -> "https://x.com".
const TRAILING_PUNCTUATION = /[.,;:!?)\]}'"»”]+$/;

/** Sorted, non-overlapping protected ranges of `text`. */
export function findProtectedRanges(text: string): ProtectedRange[] {
  const found: ProtectedRange[] = [];
  for (const [kind, re] of RULES) {
    for (const m of text.matchAll(re)) {
      let value = m[0];
      if (kind === 'url' || kind === 'mention' || kind === 'path' || kind === 'email') value = value.replace(TRAILING_PUNCTUATION, '');
      if (value.length > 1) found.push({ start: m.index!, end: m.index! + value.length, kind });
    }
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: ProtectedRange[] = [];
  for (const r of found) {
    const last = merged.at(-1);
    if (last && r.start < last.end) last.end = Math.max(last.end, r.end); // keep the outer (first) kind
    else merged.push({ ...r });
  }
  return merged;
}

/** Text with protected ranges replaced by spaces (same length, so offsets stay valid). */
export function maskProtected(text: string, ranges = findProtectedRanges(text)): string {
  let out = '';
  let pos = 0;
  for (const r of ranges) {
    out += text.slice(pos, r.start) + ' '.repeat(r.end - r.start);
    pos = r.end;
  }
  return out + text.slice(pos);
}

/** True when nothing but protected spans, numbers, punctuation and spaces is left: no prose to check. */
export function isTechnicalOnly(text: string, ranges = findProtectedRanges(text)): boolean {
  return !/\p{L}/u.test(maskProtected(text, ranges));
}

/** Whether a match [offset, offset + length) touches any protected range. */
export function overlapsProtected(match: { offset: number; length: number }, ranges: ProtectedRange[]): boolean {
  const end = match.offset + Math.max(match.length, 1);
  return ranges.some((r) => match.offset < r.end && r.start < end);
}
