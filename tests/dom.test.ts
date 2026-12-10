import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { ContentEditableAdapter, TextFieldAdapter } from '../src/content/editor-adapter.ts';
import { buildTextMap, locate, offsetOf } from '../src/content/text-map.ts';

function dom(body: string) {
  const { window } = new JSDOM(`<!doctype html><body>${body}</body>`, { pretendToBeVisual: true });
  // isTextField() in shared/dom.ts uses the global constructors.
  Object.assign(globalThis, { HTMLTextAreaElement: window.HTMLTextAreaElement, HTMLInputElement: window.HTMLInputElement });
  return window.document;
}

const editor = (doc: Document) => doc.getElementById('ed') as HTMLElement;

test('block elements and <br> become line breaks', () => {
  const doc = dom(`<div id="ed" contenteditable="true">
    <p>Olá <b>mundo</b>.</p>
    <ul><li>Um</li><li>Dois</li></ul>
    <div>linha<br>quebrada</div>
    <p><br></p>
    <p>Fim</p>
  </div>`);
  const map = buildTextMap(editor(doc));
  assert.equal(map.text, 'Olá mundo.\nUm\nDois\nlinha\nquebrada\n\nFim');
  // Every slice maps back to its Text node exactly.
  for (const { node, start } of map.slices) assert.equal(map.text.slice(start, start + node.data.length), node.data);
});

test('hidden content and extension widgets are skipped', () => {
  const doc = dom(`<style>.gone{display:none}</style><div id="ed" contenteditable="true"><p>Visível<span style="display:none">oculto</span><span class="gone">css</span><span style="visibility:hidden">invisível</span><span aria-hidden="true">aria</span><span hidden>attr</span><spellcheck-ext-root>widget</spellcheck-ext-root><span data-omnispell-widget>w</span> texto.</p></div>`);
  assert.equal(buildTextMap(editor(doc)).text, 'Visível texto.');
});

test('locate and offsetOf convert between text offsets and DOM positions', () => {
  const doc = dom(`<div id="ed" contenteditable="true"><p>ab<i>cd</i></p><p>ef</p></div>`);
  const map = buildTextMap(editor(doc));
  assert.equal(map.text, 'abcd\nef');
  const [ab, cd, ef] = map.slices.map((s) => s.node);
  // Between "ab" and "cd": a start goes forward, an end stays back.
  assert.deepEqual(locate(map, 2, false), [cd, 0]);
  assert.deepEqual(locate(map, 2, true), [ab, 2]);
  assert.deepEqual(locate(map, 5, false), [ef, 0]);
  assert.equal(locate(map, 4, false), null); // synthetic "\n"
  assert.equal(offsetOf(map, cd, 1), 3);
  assert.equal(offsetOf(map, ef, 2), 7);
});

test('contenteditable replace falls back to beforeinput/input when execCommand is unavailable', async () => {
  const doc = dom(`<div id="ed" contenteditable="true"><p>Their is a <b>error</b>.</p><p>Second line.</p></div>`);
  const el = editor(doc);
  const events: string[] = [];
  el.addEventListener('beforeinput', (e) => events.push(`before:${(e as InputEvent).inputType}:${(e as InputEvent).data}`));
  el.addEventListener('input', (e) => events.push(`input:${(e as InputEvent).data}`));
  const adapter = new ContentEditableAdapter(el);
  const text = adapter.getText();
  // Fix All order: highest offset first.
  assert.equal(await adapter.replace(text.indexOf('error'), 5, 'mistake'), true);
  assert.equal(await adapter.replace(0, 5, 'There'), true);
  assert.equal(adapter.getText(), 'There is a mistake.\nSecond line.');
  assert.deepEqual(events, ['before:insertReplacementText:mistake', 'input:mistake', 'before:insertReplacementText:There', 'input:There']);
});

test('a controlled editor that handles beforeinput itself is not edited twice', async () => {
  const doc = dom(`<div id="ed" contenteditable="true"><p>teh cat</p></div>`);
  const el = editor(doc);
  let inputs = 0;
  el.addEventListener('input', () => inputs++);
  el.addEventListener('beforeinput', (e) => {
    // Like Lexical/Slate: cancel the native action and update the model (here: the DOM) from targetRanges/data.
    e.preventDefault();
    const ie = e as InputEvent;
    const [target] = ie.getTargetRanges?.() ?? [];
    const p = el.querySelector('p')!;
    p.textContent = target ? 'the cat' : p.textContent!.replace('teh', ie.data!);
  });
  const adapter = new ContentEditableAdapter(el);
  adapter.getText();
  assert.equal(await adapter.replace(0, 3, 'the'), true);
  assert.equal(adapter.getText(), 'the cat');
  assert.equal(inputs, 0);
});

test('replace reports failure when the editor ignores the change', async () => {
  const doc = dom(`<div id="ed" contenteditable="true"><p>teh cat</p></div>`);
  const el = editor(doc);
  el.addEventListener('beforeinput', (e) => e.preventDefault()); // swallows edits, applies nothing
  const adapter = new ContentEditableAdapter(el);
  adapter.getText();
  assert.equal(await adapter.replace(0, 3, 'the'), false);
  assert.equal(adapter.getText(), 'teh cat');
});

test('textarea replace uses the native setter, keeps the caret and fires input', async () => {
  const doc = dom(`<textarea id="ta">I has a apple</textarea>`);
  const ta = doc.getElementById('ta') as HTMLTextAreaElement;
  // React-like instance override: must not swallow the change.
  let reactSaw = '';
  Object.defineProperty(ta, 'value', {
    configurable: true,
    get: () => Object.getOwnPropertyDescriptor(doc.defaultView!.HTMLTextAreaElement.prototype, 'value')!.get!.call(ta),
    set: (v: string) => (reactSaw = v),
  });
  let fired = '';
  ta.addEventListener('input', (e) => (fired = (e as InputEvent).inputType));
  ta.setSelectionRange(12, 12); // caret at the end
  const adapter = new TextFieldAdapter(ta);
  assert.equal(await adapter.replace(2, 3, 'have'), true);
  assert.equal(ta.value, 'I have a apple');
  assert.equal(ta.selectionStart, 13);
  assert.equal(fired, 'insertReplacementText');
  assert.equal(reactSaw, ''); // the prototype setter bypassed the instance property
});

test('regression: Fix All applied in reverse order through the contenteditable adapter', async () => {
  const { fixAllOrder } = await import('../src/shared/text.ts');
  const doc = dom(`<div id="ed" contenteditable="true"><p>Their is a error.</p><ul><li>She go home.</li></ul></div>`);
  const adapter = new ContentEditableAdapter(editor(doc));
  const text = adapter.getText();
  const fixes = [
    { offset: text.indexOf('Their'), length: 5, replacement: 'There' },
    { offset: text.indexOf('a error'), length: 1, replacement: 'an' },
    { offset: text.indexOf('go'), length: 2, replacement: 'goes' },
  ];
  for (const f of fixAllOrder(fixes)) assert.equal(await adapter.replace(f.offset, f.length, f.replacement), true);
  assert.equal(adapter.getText(), 'There is an error.\nShe goes home.');
});
