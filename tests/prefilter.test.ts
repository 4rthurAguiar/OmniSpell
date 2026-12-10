import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkText } from '../src/background/checker.ts';
import { findProtectedRanges, isTechnicalOnly, maskProtected, overlapsProtected } from '../src/shared/prefilter.ts';
import { applyUserFilters } from '../src/shared/text.ts';
import type { Match } from '../src/shared/types.ts';

const spans = (text: string) => findProtectedRanges(text).map((r) => `${r.kind}:${text.slice(r.start, r.end)}`);

test('finds URLs, e-mails, code, mentions, hashtags, paths and identifiers', () => {
  assert.deepEqual(spans('Veja https://exemplo.com.br/a?b=1. ou www.site.org, e escreva para ana.souza+tag@empresa.com.br.'), [
    'url:https://exemplo.com.br/a?b=1',
    'url:www.site.org',
    'email:ana.souza+tag@empresa.com.br',
  ]);
  assert.deepEqual(spans('Rode `npm run build` e fale com @joao_silva sobre #Fase4!'), ['code:`npm run build`', 'mention:@joao_silva', 'hashtag:#Fase4']);
  assert.deepEqual(spans('Abra C:\\Users\\ana\\file.txt ou /usr/local/bin e chame getUserName ou MAX_RETRY_COUNT.'), [
    'path:C:\\Users\\ana\\file.txt',
    'path:/usr/local/bin',
    'identifier:getUserName',
    'identifier:MAX_RETRY_COUNT',
  ]);
  const block = 'Antes.\n```js\nconst x = teh(1);\n```\nDepois.';
  assert.deepEqual(spans(block), ['code-block:```js\nconst x = teh(1);\n```']);
});

test('does not protect ordinary prose', () => {
  assert.deepEqual(spans('Ele e/ou ela chegam em 10/12/2026 às 9h; C# e C++ são linguagens, guarda-chuva também.'), []);
  assert.deepEqual(spans('Their is a error in this sentense. Olá, tudo bem?'), []);
});

test('an e-mail inside a URL or a mention inside code is one merged range', () => {
  const text = 'Link: https://x.com/@ana e `@bot ping`';
  assert.deepEqual(spans(text), ['url:https://x.com/@ana', 'code:`@bot ping`']);
});

test('masking keeps offsets and technical-only detection', () => {
  const text = 'Oi `x` fim';
  assert.equal(maskProtected(text), 'Oi     fim');
  assert.equal(maskProtected(text).length, text.length);
  assert.equal(isTechnicalOnly('https://exemplo.com — `npm i` @ana #tag 2026, 42%!'), true);
  assert.equal(isTechnicalOnly('```\nconst a = 1;\n```'), true);
  assert.equal(isTechnicalOnly('Veja https://exemplo.com agora'), false);
});

test('overlapsProtected treats touching and zero-length matches correctly', () => {
  const ranges = [{ start: 10, end: 20, kind: 'url' as const }];
  assert.equal(overlapsProtected({ offset: 5, length: 5 }, ranges), false); // ends where the URL starts
  assert.equal(overlapsProtected({ offset: 5, length: 6 }, ranges), true);
  assert.equal(overlapsProtected({ offset: 19, length: 0 }, ranges), true);
  assert.equal(overlapsProtected({ offset: 20, length: 3 }, ranges), false);
});

// ---------- checkText with a fake provider ----------

function fakeProvider(misspelled: string[]) {
  const calls: { text: string; language: string }[] = [];
  return {
    calls,
    name: 'fake',
    async check(text: string, language: string): Promise<Match[]> {
      calls.push({ text, language });
      const out: Match[] = [];
      for (const word of misspelled) {
        for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + 1)) {
          out.push({ id: '', offset: i, length: word.length, message: '', shortMessage: '', replacements: ['x'], category: 'spelling', ruleId: 'FAKE' });
        }
      }
      return out;
    },
  };
}

const signal = new AbortController().signal;

test('technical-only sentences are never sent to the provider', async () => {
  const provider = fakeProvider([]);
  await checkText(provider, 'https://exemplo.com/pagina. `npm run build`. @maria #urgente 2026! Agora um texto de verdade aqui.', { language: 'pt-BR', localDetection: true }, signal);
  assert.equal(provider.calls.length, 1);
  assert.ok(!provider.calls[0].text.includes('npm'), provider.calls[0].text);
  assert.ok(provider.calls[0].text.includes('texto de verdade'));
  const none = fakeProvider([]);
  await checkText(none, '```\nconst teh = 1;\n```\n@ana #tag https://x.y/z', { language: 'auto', localDetection: true }, signal);
  assert.equal(none.calls.length, 0);
});

test('matches inside URLs, e-mails, code or mentions are suppressed; real errors are kept', async () => {
  const text = 'Acesse https://exemplo.com/concerteza e mande para concerteza@ex.com, concerteza. Rode `concerteza --fix` com @concerteza.';
  const provider = fakeProvider(['concerteza']);
  const matches = await checkText(provider, text, { language: 'pt-BR', localDetection: true }, signal);
  assert.equal(matches.length, 1);
  assert.equal(text.slice(matches[0].offset, matches[0].offset + matches[0].length), 'concerteza');
  assert.equal(matches[0].offset, text.indexOf(', concerteza.') + 2);
});

test('dictionary words are suppressed whatever the category', () => {
  const m = (offset: number, length: number, category: Match['category']): Match => ({ id: '', offset, length, message: '', shortMessage: '', replacements: [], category, ruleId: 'R' });
  const text = 'OmniSpell é ótimo';
  const kept = applyUserFilters([m(0, 9, 'spelling'), m(0, 9, 'grammar'), m(12, 5, 'style')], text, { dictionary: ['omnispell'], ignoredRules: [] });
  assert.deepEqual(kept.map((k) => k.offset), [12]);
});

test('sentences are batched per detected language and cached by effective language', async () => {
  const text = 'Eu acho que a gente devemos ir amanhã cedo. I think we should go tomorrow morning. Os menino foi para escola cedo hoje.';
  const provider = fakeProvider([]);
  await checkText(provider, text, { language: 'auto', localDetection: true }, signal);
  assert.deepEqual(provider.calls.map((c) => c.language).sort(), ['en-US', 'pt-BR']);
  assert.equal(provider.calls.find((c) => c.language === 'pt-BR')!.text.split('. ').length, 2);
  // Same sentences again: served from the cache, even when the user now picks pt-BR explicitly.
  const again = fakeProvider([]);
  await checkText(again, 'Eu acho que a gente devemos ir amanhã cedo.', { language: 'pt-BR', localDetection: true }, signal);
  assert.equal(again.calls.length, 0);
  // With local detection off, "auto" is sent as before.
  const off = fakeProvider([]);
  await checkText(off, 'Uma frase nova para testar sem detecção local.', { language: 'auto', localDetection: false }, signal);
  assert.deepEqual(off.calls.map((c) => c.language), ['auto']);
});
