import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LRU } from '../src/background/lru.ts';
import { applyReplacements, applyUserFilters, chunk, fixAllOrder, rebase, segmentSentences } from '../src/shared/text.ts';

const m = (offset: number, length: number) => ({ offset, length });

test('segmentSentences covers the text with offsets', () => {
  const text = 'Eu gosto de café. Ele não gosta! Will it work?';
  const parts = segmentSentences(text, 'pt-BR');
  assert.equal(parts.length, 3);
  assert.equal(parts.map((p) => p.text).join(''), text);
  for (const p of parts) assert.equal(text.slice(p.start, p.start + p.text.length), p.text);
});

test('chunk groups by at most n', () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 4), [[1, 2, 3, 4], [5]]);
});

test('LRU evicts the least recently used key', () => {
  const lru = new LRU<number>(2);
  lru.set('a', 1);
  lru.set('b', 2);
  lru.get('a');
  lru.set('c', 3);
  assert.equal(lru.get('b'), undefined);
  assert.equal(lru.get('a'), 1);
  assert.equal(lru.size, 2);
});

test('rebase keeps, shifts and drops ranges around an edit', () => {
  const prev = 'teh cat sat on teh mat';
  const next = 'the cat sat on teh mat'; // "teh" -> "the" at 0
  assert.deepEqual(rebase([m(0, 3), m(15, 3)], prev, next), [m(15, 3)]);
  // Inserting text before a range shifts it; typing at a word's end drops that word.
  assert.deepEqual(rebase([m(15, 3)], prev, 'XX' + prev), [m(17, 3)]);
  assert.deepEqual(rebase([m(15, 3)], prev, 'teh cat sat on tehx mat'), []);
});

test('fixAllOrder applies from the highest offset and skips overlaps', () => {
  const order = fixAllOrder([m(0, 3), m(10, 5), m(12, 2), m(20, 1)]);
  assert.deepEqual(order, [m(20, 1), m(12, 2), m(0, 3)]);
  let text = 'abc..........';
  for (const r of fixAllOrder([m(0, 1), m(2, 1)])) text = text.slice(0, r.offset) + 'XY' + text.slice(r.offset + r.length);
  assert.ok(text.startsWith('XYbXY'));
});

test('applyUserFilters honours ignored rules and the dictionary', () => {
  const base = { id: '', message: '', shortMessage: '', replacements: [] };
  const matches = [
    { ...base, offset: 0, length: 5, category: 'spelling' as const, ruleId: 'MORFOLOGIK' },
    { ...base, offset: 6, length: 3, category: 'grammar' as const, ruleId: 'AGREEMENT' },
  ];
  assert.equal(applyUserFilters(matches, 'Orcas foo', { dictionary: ['orcas'], ignoredRules: [] }).length, 1);
  assert.equal(applyUserFilters(matches, 'Orcas foo', { dictionary: [], ignoredRules: ['AGREEMENT'] }).length, 1);
});

test('applyReplacements applies every fix from the end and rebase keeps the rest aligned', () => {
  const text = 'Their is a error in this sentense.';
  const edits = [
    { offset: 0, length: 5, replacement: 'There' },
    { offset: 9, length: 1, replacement: 'an' },
    { offset: 25, length: 8, replacement: 'sentence' },
  ];
  assert.equal(applyReplacements(text, edits), 'There is an error in this sentence.');
  // After applying only the middle fix, the last match shifts by +1 and the applied one disappears.
  const next = applyReplacements(text, [edits[1]]);
  assert.deepEqual(rebase(edits, text, next).map((e) => e.offset), [0, 26]);
});
