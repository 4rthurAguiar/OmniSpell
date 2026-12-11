import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { installDismiss, isOutside } from '../src/content/dismiss.ts';

function setup() {
  const { window } = new JSDOM('<!doctype html><body><textarea id="ta"></textarea><spellcheck-ext-root></spellcheck-ext-root></body>');
  const doc = window.document;
  const host = doc.querySelector('spellcheck-ext-root')!;
  const button = doc.createElement('button');
  host.attachShadow({ mode: 'open' }).append(button);
  const calls: string[] = [];
  const controller = new window.AbortController();
  installDismiss(doc, host, { outside: () => calls.push('outside'), inside: () => calls.push('inside'), escape: () => calls.push('escape') }, controller.signal);
  const pointerdown = (el: Element) => el.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, composed: true }));
  const key = (k: string) => doc.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true }));
  return { window, doc, host, button, calls, controller, pointerdown, key };
}

test('pointerdown outside <spellcheck-ext-root> dismisses; inside its shadow root does not', () => {
  const { doc, host, button, calls, pointerdown } = setup();
  pointerdown(button); // inside the shadow root: composedPath contains the host
  pointerdown(host);
  assert.deepEqual(calls, ['inside', 'inside']);
  pointerdown(doc.getElementById('ta')!);
  pointerdown(doc.body);
  assert.deepEqual(calls, ['inside', 'inside', 'outside', 'outside']);
});

test('isOutside follows composedPath across shadow roots', () => {
  const { window, doc, host, button } = setup();
  const seen: boolean[] = [];
  // composedPath() is only populated while the event is being dispatched.
  doc.addEventListener('click', (e) => seen.push(isOutside(e, host)), { capture: true });
  button.dispatchEvent(new window.MouseEvent('click', { bubbles: true, composed: true }));
  doc.body.dispatchEvent(new window.MouseEvent('click', { bubbles: true, composed: true }));
  assert.deepEqual(seen, [false, true]);
});

test('Escape dismisses, other keys do not, and nothing fires after teardown', () => {
  const { doc, calls, controller, pointerdown, key } = setup();
  key('a');
  key('Escape');
  assert.deepEqual(calls, ['escape']);
  controller.abort();
  key('Escape');
  pointerdown(doc.body);
  assert.deepEqual(calls, ['escape']);
});
