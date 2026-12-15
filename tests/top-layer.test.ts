import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { demoteTopLayer, promoteTopLayer, resolveHostContainer } from '../src/content/ui/top-layer.ts';

/** Simulates a browser <dialog> whose `:modal` pseudo-class matches when `modal` is true (jsdom lacks `:modal`). */
function patchModalDialog(doc: Document, dialog: Element, isModal: () => boolean): void {
  const origMatches = dialog.matches.bind(dialog);
  dialog.matches = (sel: string) => (sel === ':modal' ? isModal() : origMatches(sel));
  const origQsa = doc.querySelectorAll.bind(doc);
  doc.querySelectorAll = ((sel: string) => {
    if (sel === 'dialog:modal') return (isModal() ? [dialog] : []) as unknown as NodeListOf<Element>;
    return origQsa(sel);
  }) as typeof doc.querySelectorAll;
}

/** Attaches fake Popover API methods to an element and records the call sequence. */
function patchPopover(el: HTMLElement) {
  let open = false;
  const calls: string[] = [];
  const origMatches = el.matches.bind(el);
  el.matches = (sel: string) => (sel === ':popover-open' ? open : origMatches(sel));
  (el as HTMLElement & { showPopover(): void; hidePopover(): void }).showPopover = () => {
    calls.push('show');
    open = true;
  };
  (el as HTMLElement & { showPopover(): void; hidePopover(): void }).hidePopover = () => {
    calls.push('hide');
    open = false;
  };
  return { calls, isOpen: () => open };
}

test('resolveHostContainer returns documentElement normally, modal <dialog> while open, and returns to documentElement on close', () => {
  const { window } = new JSDOM('<!doctype html><body><dialog id="d"><textarea id="ta"></textarea></dialog></body>');
  const doc = window.document;
  const dialog = doc.getElementById('d')!;
  const ta = doc.getElementById('ta')!;
  let modal = false;
  patchModalDialog(doc, dialog, () => modal);

  assert.equal(resolveHostContainer(doc, ta), doc.documentElement);
  modal = true;
  assert.equal(resolveHostContainer(doc, ta), dialog);
  // Even without a target (e.g. iframe portaled to top window), attaches inside the open modal dialog so UI is not inert.
  assert.equal(resolveHostContainer(doc), dialog);
  modal = false;
  assert.equal(resolveHostContainer(doc, ta), doc.documentElement);
});

test('resolveHostContainer finds a modal <dialog> enclosing an editor inside a shadow root', () => {
  const { window } = new JSDOM('<!doctype html><body><div id="host"></div></body>');
  const doc = window.document;
  const shadow = doc.getElementById('host')!.attachShadow({ mode: 'open' });
  shadow.innerHTML = '<dialog id="d"><textarea id="ta"></textarea></dialog>';
  const dialog = shadow.getElementById('d')!;
  const ta = shadow.getElementById('ta')!;
  const origMatches = dialog.matches.bind(dialog);
  dialog.matches = (sel: string) => (sel === ':modal' ? true : origMatches(sel));

  assert.equal(resolveHostContainer(doc, ta), dialog);
});

test('resolveHostContainer uses fullscreen container elements and ignores replaced elements like <video>', () => {
  const { window } = new JSDOM('<!doctype html><body><div id="fs"></div><video id="v"></video></body>');
  const doc = window.document;
  const div = doc.getElementById('fs')!;
  const video = doc.getElementById('v')!;

  Object.defineProperty(doc, 'fullscreenElement', { configurable: true, get: () => div });
  assert.equal(resolveHostContainer(doc), div);

  Object.defineProperty(doc, 'fullscreenElement', { configurable: true, get: () => video });
  assert.equal(resolveHostContainer(doc), doc.documentElement);
});

test('promoteTopLayer opens popover="manual", re-promotes only on bringToFront, and demoteTopLayer hides it', () => {
  const { window } = new JSDOM('<!doctype html><body><div id="app"></div></body>');
  const el = window.document.getElementById('app')!;
  const pop = patchPopover(el);

  assert.equal(promoteTopLayer(el, false), true);
  assert.equal(el.getAttribute('popover'), 'manual');
  assert.deepEqual(pop.calls, ['show']);

  // Already open + bringToFront=false (e.g. scroll/reposition): no hide/show flicker.
  assert.equal(promoteTopLayer(el, false), true);
  assert.deepEqual(pop.calls, ['show']);

  // Opening a correction panel (bringToFront=true): hides and re-shows to sit at the very top of the Top Layer.
  assert.equal(promoteTopLayer(el, true), true);
  assert.deepEqual(pop.calls, ['show', 'hide', 'show']);

  demoteTopLayer(el);
  assert.equal(pop.isOpen(), false);
  assert.deepEqual(pop.calls, ['show', 'hide', 'show', 'hide']);

  // Calling demoteTopLayer again while closed is a no-op.
  demoteTopLayer(el);
  assert.deepEqual(pop.calls, ['show', 'hide', 'show', 'hide']);
});

test('promoteTopLayer gracefully returns false when Popover API is unavailable', () => {
  const { window } = new JSDOM('<!doctype html><body><div id="app"></div></body>');
  const el = window.document.getElementById('app')!;
  assert.equal(promoteTopLayer(el, true), false);
  assert.equal(el.getAttribute('popover'), null);
  demoteTopLayer(el); // must not throw
});
