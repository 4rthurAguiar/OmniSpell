import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ISO_TO_LANGUAGETOOL, MIN_DETECT_LENGTH, detectLanguage } from '../src/background/language-detect.ts';
import { resolveLanguage } from '../src/background/checker.ts';

test('detects the supported languages on-device', () => {
  const samples: [string, string][] = [
    ['Eu acho que a gente devemos ir amanhã cedo.', 'pt-BR'],
    ['Ontem eu fui no mercado e comprei pão, leite e ovo.', 'pt-BR'],
    ['Este é um texto com erros de ortografia, como excessão e concerteza.', 'pt-BR'],
    ['I think we should go tomorrow morning.', 'en-US'],
    ['Their is a error in this sentense.', 'en-US'],
    ['Creo que deberíamos ir mañana por la mañana.', 'es'],
    ['Los niños va a la escuela.', 'es'],
    ['Je pense que nous devrions partir demain matin.', 'fr'],
    ['Ich denke, wir sollten morgen früh gehen.', 'de-DE'],
    ['Penso che dovremmo andare domani mattina.', 'it'],
    ['Ik denk dat we morgen vroeg moeten gaan.', 'nl'],
  ];
  for (const [text, expected] of samples) assert.equal(detectLanguage(text), expected, text);
});

test('short texts (< 20 chars, URLs and code not counted) fall back to null -> "auto"', () => {
  assert.equal(MIN_DETECT_LENGTH, 20);
  assert.equal(detectLanguage('Eu acho que não.'), null); // 16 chars
  assert.equal(detectLanguage('oi'), null);
  assert.equal(detectLanguage('Veja https://exemplo.com.br/uma/pagina/bem/longa e me avise'), null);
});

test('ambiguous or unknown text is not guessed', () => {
  assert.equal(detectLanguage('Olá amigo, hello friend, hola amigo'), null); // three languages mixed
  assert.equal(detectLanguage('Taxi hotel restaurant bar pizza menu'), null); // loanwords only
  assert.equal(detectLanguage('Lorem ipsum dolor sit amet consectetur'), null); // unsupported language
});

test('ISO 639-3 codes map to LanguageTool codes', () => {
  assert.deepEqual(ISO_TO_LANGUAGETOOL, { por: 'pt-BR', eng: 'en-US', spa: 'es', fra: 'fr', deu: 'de-DE', ita: 'it', nld: 'nl' });
});

test('resolveLanguage: user choice wins, then sentence, then whole text, then "auto"', () => {
  const textLang = () => 'pt-BR';
  const none = () => null;
  assert.equal(resolveLanguage('I think we should go tomorrow.', textLang, { language: 'fr', localDetection: true }), 'fr');
  assert.equal(resolveLanguage('I think we should go tomorrow.', textLang, { language: 'auto', localDetection: false }), 'auto');
  assert.equal(resolveLanguage('I think we should go tomorrow.', textLang, { language: 'auto', localDetection: true }), 'en-US');
  assert.equal(resolveLanguage('Ok, valeu!', textLang, { language: 'auto', localDetection: true }), 'pt-BR'); // short: uses the text's language
  assert.equal(resolveLanguage('Ok, valeu!', none, { language: 'auto', localDetection: true }), 'auto');
});
