import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { BLUR_CONFIRM_MS, MESSAGE_GRACE_MS, OPEN_GRACE_MS, installAutoClose } from '../src/sidepanel/autoclose.ts';

type Listener = (msg: unknown, sender: { tab?: { windowId: number } }) => void;

function setup() {
  const { window } = new JSDOM('<!doctype html><body><textarea></textarea><button>Reescrever</button></body>');
  let clock = 1_000;
  let closed = 0;
  let focused = true;
  window.close = () => void closed++;
  window.document.hasFocus = () => focused;
  const listeners: Listener[] = [];
  const onMessage = { addListener: (fn: Listener) => void listeners.push(fn) } as unknown as Parameters<typeof installAutoClose>[1];
  const panel = installAutoClose(window as unknown as Window, onMessage, () => clock);
  panel.opened();
  return {
    window,
    panel,
    closed: () => closed,
    advance: (ms: number) => void (clock += ms),
    setFocus: (f: boolean) => void (focused = f),
    blur: () => window.dispatchEvent(new window.Event('blur')),
    send: (msg: unknown, sender = {}) => listeners.forEach((fn) => fn(msg, sender)),
    settle: () => new Promise((r) => setTimeout(r, BLUR_CONFIRM_MS + 30)),
  };
}

test('blur closes the panel once the opening grace period is over and focus really left', async () => {
  const p = setup();
  p.setFocus(false);
  p.advance(OPEN_GRACE_MS - 100);
  p.blur(); // still opening
  await p.settle();
  assert.equal(p.closed(), 0);
  p.advance(200);
  p.blur();
  await p.settle();
  assert.equal(p.closed(), 1);
});

test('blur while the panel document keeps focus (moving between its controls) does not close', async () => {
  const p = setup();
  p.advance(1_000);
  p.blur();
  await p.settle();
  assert.equal(p.closed(), 0);
});

test('a click inside the OmniSpell UI (keep-sidepanel) or a new request cancels the pending blur close', async () => {
  const p = setup();
  p.setFocus(false);
  p.advance(1_000);
  p.blur();
  p.send({ type: 'keep-sidepanel' });
  await p.settle();
  assert.equal(p.closed(), 0);
  p.advance(1_000);
  p.blur();
  p.panel.opened();
  await p.settle();
  assert.equal(p.closed(), 0);
});

test('Escape closes; other keys do not', () => {
  const p = setup();
  p.window.dispatchEvent(new p.window.KeyboardEvent('keydown', { key: 'a' }));
  assert.equal(p.closed(), 0);
  p.window.document.querySelector('textarea')!.dispatchEvent(new p.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(p.closed(), 1);
});

test('close-sidepanel message closes after the grace period, only for this window', () => {
  const p = setup();
  p.panel.setWindowId(7);
  p.advance(MESSAGE_GRACE_MS - 50);
  p.send({ type: 'close-sidepanel' }); // the click that opened the panel
  assert.equal(p.closed(), 0);
  p.advance(100);
  p.send({ type: 'other' });
  p.send({ type: 'close-sidepanel', windowId: 8 }); // another browser window
  p.send({ type: 'close-sidepanel' }, { tab: { windowId: 8 } });
  assert.equal(p.closed(), 0);
  p.send({ type: 'close-sidepanel', windowId: 7 });
  p.send({ type: 'close-sidepanel' }, { tab: { windowId: 7 } });
  assert.equal(p.closed(), 2);
});

test('hold keeps the panel open while "Aplicar no campo" runs and restarts the grace period', async () => {
  const p = setup();
  p.setFocus(false);
  p.advance(1_000);
  let finish!: () => void;
  const applying = p.panel.hold(new Promise<void>((r) => (finish = r)));
  p.blur(); // the page field took focus
  p.send({ type: 'close-sidepanel' });
  await p.settle();
  assert.equal(p.closed(), 0);
  finish();
  await applying;
  p.blur();
  p.send({ type: 'close-sidepanel' });
  await p.settle();
  assert.equal(p.closed(), 0); // right after applying
  p.advance(1_000);
  p.blur();
  await p.settle();
  assert.equal(p.closed(), 1);
});

test('the × button pattern: window.close() from a click inside the panel', () => {
  const p = setup();
  const button = p.window.document.querySelector('button')!;
  button.addEventListener('click', () => p.window.close());
  button.click();
  assert.equal(p.closed(), 1);
});
