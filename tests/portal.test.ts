import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { answerOffsetRequests, findFrameForWindow, frameOffset, sameOriginOffset } from '../src/content/frame-offset.ts';
import {
  PORTAL_ACTION_MSG,
  PORTAL_STATE_MSG,
  applyPortalState,
  buildPortalState,
  createRemoteActions,
  routePortalMessage,
  runPortalAction,
  type PortalAction,
  type PortalState,
  type RemoteView,
} from '../src/content/portal.ts';
import { placePanel, VIEWPORT_MARGIN } from '../src/content/ui/placement.ts';
import type { UIActions } from '../src/content/ui/store.ts';
import type { Match } from '../src/shared/types.ts';

// ---------- placement ----------

const viewport = { width: 1280, height: 720 };
const rect = (left: number, top: number, w = 60, h = 18) => ({ left, top, right: left + w, bottom: top + h });

test('panel opens below the word when there is room, above it near the bottom of the screen', () => {
  const size = { width: 320, height: 240 };
  assert.deepEqual(placePanel(rect(100, 100), size, viewport), { left: 100, top: 124, side: 'below' });
  const nearBottom = placePanel(rect(100, 650), size, viewport); // chat box at the footer
  assert.equal(nearBottom.side, 'above');
  assert.equal(nearBottom.top, 650 - 6 - 240);
});

test('panel is clamped 8px inside all four edges', () => {
  const size = { width: 320, height: 240 };
  const right = placePanel(rect(1250, 100), size, viewport);
  assert.equal(right.left, viewport.width - VIEWPORT_MARGIN - 320);
  assert.equal(placePanel(rect(-50, 100), size, viewport).left, VIEWPORT_MARGIN);
  // Fits neither below nor above: roomier side, then clamped so it stays fully visible.
  const tall = placePanel(rect(100, 300), { width: 320, height: 500 }, viewport);
  assert.ok(tall.top >= VIEWPORT_MARGIN && tall.top + 500 <= viewport.height - VIEWPORT_MARGIN, JSON.stringify(tall));
  // Taller than the viewport (CSS caps it at 100vh - 16px): pinned to the top margin.
  assert.equal(placePanel(rect(100, 300), { width: 320, height: 2000 }, viewport).top, VIEWPORT_MARGIN);
  // Tiny screen: never negative.
  const small = placePanel(rect(10, 10), { width: 320, height: 240 }, { width: 200, height: 150 });
  assert.equal(small.left, VIEWPORT_MARGIN);
  assert.equal(small.top, VIEWPORT_MARGIN);
});

test('align end lines the summary up with the badge right edge', () => {
  const p = placePanel(rect(900, 100, 22, 22), { width: 300, height: 200 }, viewport, { align: 'end' });
  assert.equal(p.left, 922 - 300);
});

// ---------- frame offsets ----------

const box = (left: number, top: number) => () => ({ left, top, right: left + 400, bottom: top + 85, width: 400, height: 85, x: left, y: top, toJSON() {} }) as DOMRect;

test('same-origin nested iframes add each frame rect plus its border and padding', () => {
  const { window } = new JSDOM('<!doctype html><body><iframe id="outer" style="border-left-width:3px;border-top-width:4px;padding-left:2px;padding-top:5px"></iframe></body>');
  const outer = window.document.getElementById('outer') as HTMLIFrameElement;
  outer.getBoundingClientRect = box(100, 200);
  const outerWin = outer.contentWindow!;
  const inner = outerWin.document.createElement('iframe');
  inner.setAttribute('style', 'border-left-width:1px;border-top-width:1px');
  outerWin.document.body.append(inner);
  inner.getBoundingClientRect = box(10, 20);
  const innerWin = inner.contentWindow!;
  assert.deepEqual(sameOriginOffset(window as unknown as Window), { x: 0, y: 0 });
  assert.deepEqual(sameOriginOffset(outerWin as unknown as Window), { x: 105, y: 209 });
  assert.deepEqual(sameOriginOffset(innerWin as unknown as Window), { x: 105 + 11, y: 209 + 21 });
});

/**
 * Minimal window graph for the cross-origin path: frameElement is null, only postMessage crosses frames.
 * In this graph asks only come from a window's (single) child and answers only from its parent, which is
 * how the browser would fill event.source.
 */
interface FakeWin {
  parent: FakeWin;
  top: FakeWin;
  frameElement: null;
  child?: FakeWin;
  frames: { contentWindow: FakeWin; getBoundingClientRect(): { left: number; top: number } }[];
  document: { querySelectorAll(): FakeWin['frames'] };
  getComputedStyle(): Record<string, string>;
  addEventListener(type: string, fn: (e: { data: { type?: string }; source: unknown }) => void): void;
  removeEventListener(type: string, fn: (e: { data: { type?: string }; source: unknown }) => void): void;
  postMessage(data: { type?: string }): void;
}

function fakeWindow(parent: FakeWin | null, frameRect?: { left: number; top: number }): FakeWin {
  const listeners = new Set<(e: { data: { type?: string }; source: unknown }) => void>();
  const win: FakeWin = {
    parent: null as unknown as FakeWin,
    top: null as unknown as FakeWin,
    frameElement: null,
    frames: [],
    document: { querySelectorAll: () => win.frames },
    getComputedStyle: () => ({ borderLeftWidth: '2px', borderTopWidth: '2px', paddingLeft: '0px', paddingTop: '0px' }),
    addEventListener: (_, fn) => void listeners.add(fn),
    removeEventListener: (_, fn) => void listeners.delete(fn),
    postMessage(data) {
      const source = data.type === 'ask' ? win.child : win.parent;
      setTimeout(() => [...listeners].forEach((fn) => fn({ data, source })), 0);
    },
  };
  win.parent = parent ?? win;
  win.top = parent ? parent.top : win;
  if (parent && frameRect) {
    parent.child = win;
    parent.frames.push({ contentWindow: win, getBoundingClientRect: () => frameRect });
  }
  return win;
}

test('cross-origin frames chain postMessage requests up to the top window (coordinates only)', async () => {
  const top = fakeWindow(null);
  const mid = fakeWindow(top, { left: 50, top: 60 });
  const leaf = fakeWindow(mid, { left: 7, top: 8 });
  answerOffsetRequests(top as unknown as Window);
  answerOffsetRequests(mid as unknown as Window);
  const offset = await frameOffset(leaf as unknown as Window, 200);
  assert.deepEqual(offset, { x: 50 + 2 + 7 + 2, y: 60 + 2 + 8 + 2 });
});

test('cross-origin request nobody answers times out to null (local rendering fallback)', async () => {
  const top = fakeWindow(null); // no loader listening up there
  const leaf = fakeWindow(top, { left: 1, top: 1 });
  assert.equal(await frameOffset(leaf as unknown as Window, 30), null);
});

test('findFrameForWindow locates iframes nested inside open shadow roots', () => {
  const { window } = new JSDOM('<!doctype html><body><div id="wc"></div></body>');
  const shadow = window.document.getElementById('wc')!.attachShadow({ mode: 'open' });
  const iframe = window.document.createElement('iframe');
  shadow.append(iframe);
  assert.equal(findFrameForWindow(window.document, iframe.contentWindow!), iframe);
});

// ---------- protocol ----------

const match: Match = { id: 'R:4', offset: 4, length: 5, message: 'Erro', shortMessage: '', replacements: ['casa'], category: 'spelling', ruleId: 'R' };

function spyActions() {
  const calls: [string, unknown[]][] = [];
  const actions = new Proxy({} as UIActions, { get: (_, name: string) => (...args: unknown[]) => void calls.push([name, args]) });
  return { actions, calls };
}

test('iframe -> top -> action -> iframe, through the service worker routing', async () => {
  // Iframe builds its state in top coordinates.
  const ui = { card: { match, word: 'caaza', rect: rect(10, 20) }, summaryOpen: true, anchor: rect(0, 0, 400, 85), matches: [match], text: 'Uma caaza', status: 'done' as const, error: '' };
  const state = buildPortalState(ui, { x: 100, y: 500 }, 'inst-1', 1);
  assert.deepEqual(state.card!.rect, { left: 110, top: 520, right: 170, bottom: 538 });
  assert.deepEqual(state.summary!.anchor, { left: 100, top: 500, right: 500, bottom: 585 });

  // Service worker: states go up to frame 0 tagged with the owner frame; actions go back down.
  const owner = spyActions();
  let remote: RemoteView | null = null;
  const seen = new Map<string, number>();
  const tabs = async (_tabId: number, msg: unknown, frameId: number) => {
    if (frameId === 0) {
      const next = applyPortalState(remote, msg as PortalState, seen);
      if (next !== undefined) remote = next;
      return { ok: true };
    }
    assert.equal(frameId, 3);
    return { ok: runPortalAction(msg as PortalAction, owner.actions, { dismiss: () => owner.calls.push(['dismiss', []]), reposition: () => {} }) };
  };
  assert.deepEqual(await routePortalMessage(state, { tab: { id: 9 }, frameId: 3 }, tabs), { ok: true });
  assert.equal(remote!.ownerFrameId, 3);
  assert.equal(remote!.card!.word, 'caaza');

  // Clicking the suggestion in the top window applies it in the iframe.
  const sent: Promise<unknown>[] = [];
  const remoteActions = createRemoteActions(remote!.ownerFrameId, (msg) => sent.push(routePortalMessage(msg, { tab: { id: 9 }, frameId: 0 }, tabs)!));
  remoteActions.apply(match, 'casa');
  remoteActions.fixAll();
  remoteActions.cardHover(true);
  remoteActions.openCard(match);
  remoteActions.closeSelection(); // top-only: not forwarded
  assert.deepEqual(await Promise.all(sent), [{ ok: true }, { ok: true }, { ok: true }, { ok: true }]);
  assert.deepEqual(owner.calls.map(([n]) => n), ['apply', 'fixAll', 'cardHover', 'openCard']);
  assert.deepEqual(owner.calls[0][1], [match, 'casa']);

  // Closing (or the iframe unloading) sends an empty state: the top window drops the card.
  const closed = buildPortalState({ ...ui, card: null, summaryOpen: false }, { x: 0, y: 0 }, 'inst-1', 2);
  await routePortalMessage(closed, { tab: { id: 9 }, frameId: 3 }, tabs);
  assert.equal(remote, null);
  // A late, older message does not bring it back.
  await routePortalMessage(state, { tab: { id: 9 }, frameId: 3 }, tabs);
  assert.equal(remote, null);
});

test('top keeps the newest view: stale seq ignored, empty state of another instance ignored', () => {
  const seen = new Map<string, number>();
  const msg = (instance: string, seq: number, open: boolean): PortalState => ({
    type: PORTAL_STATE_MSG,
    instance,
    seq,
    ownerFrameId: instance === 'a' ? 1 : 2,
    card: open ? { match, word: 'x', rect: rect(0, 0) } : null,
    summary: null,
  });
  const a = applyPortalState(null, msg('a', 2, true), seen)!;
  assert.equal(a.instance, 'a');
  assert.equal(applyPortalState(a, msg('a', 1, false), seen), undefined); // older
  assert.equal(applyPortalState(a, msg('b', 1, false), seen), undefined); // b closing does not close a's card
  assert.equal(applyPortalState(a, msg('a', 3, false), seen), null);
  assert.equal(applyPortalState(null, { ...msg('c', 1, true), ownerFrameId: undefined }, seen), undefined); // not routed
});

test('routing rejects the wrong direction, unknown actions and dead frames', async () => {
  const never = async () => assert.fail('must not be sent');
  const state = { type: PORTAL_STATE_MSG, instance: 'i', seq: 1, card: null, summary: null };
  assert.equal(routePortalMessage(state, { tab: { id: 1 }, frameId: 0 }, never), null); // top cannot portal to itself
  assert.equal(routePortalMessage({ type: PORTAL_ACTION_MSG, ownerFrameId: 2 }, { tab: { id: 1 }, frameId: 2 }, never), null); // only the top sends actions
  assert.equal(routePortalMessage({ type: PORTAL_ACTION_MSG, ownerFrameId: 0 }, { tab: { id: 1 }, frameId: 0 }, never), null);
  assert.equal(routePortalMessage(state, { frameId: 2 }, never), null); // not from a tab
  assert.equal(routePortalMessage({ type: 'check' }, { tab: { id: 1 }, frameId: 2 }, never), null);
  const gone = async () => {
    throw new Error('Could not establish connection. Receiving end does not exist.');
  };
  assert.deepEqual(await routePortalMessage(state, { tab: { id: 1 }, frameId: 2 }, gone), { ok: false }); // -> local rendering
  const owner = spyActions();
  const ok = runPortalAction({ type: PORTAL_ACTION_MSG, action: 'constructor' as never, args: [] }, owner.actions, { dismiss() {}, reposition() {} });
  assert.equal(ok, false);
  assert.deepEqual(owner.calls, []);
});
