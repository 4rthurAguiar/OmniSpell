// Portal protocol: an editor inside a (small) iframe has its card and summary drawn by the top window.
//   iframe engine --PORTAL_STATE--> service worker --(frameId 0, + ownerFrameId)--> top engine (renders)
//   top engine --PORTAL_ACTION--> service worker --(frameId ownerFrameId)--> iframe engine (edits its editor)
// The iframe keeps the source of truth (its UI store); the top only mirrors it.
import type { Match } from '../shared/types.ts';
import type { Point } from './frame-offset.ts';
import type { CardState, Rect, Status, UIActions } from './ui/store.ts';

export const PORTAL_STATE_MSG = 'omnispell:portal-state';
export const PORTAL_ACTION_MSG = 'omnispell:portal-action';

export interface PortalSummary {
  anchor: Rect;
  matches: Match[];
  text: string;
  status: Status;
  error: string;
}

export interface PortalState {
  type: typeof PORTAL_STATE_MSG;
  /** Random id of the iframe's engine instance (frame ids survive navigations, seq does not). */
  instance: string;
  seq: number;
  card: CardState | null;
  summary: PortalSummary | null;
  /** Added by the service worker. */
  ownerFrameId?: number;
}

export interface RemoteView {
  ownerFrameId: number;
  instance: string;
  seq: number;
  card: CardState | null;
  summary: PortalSummary | null;
}

const FORWARDED = ['apply', 'fixAll', 'ignoreRule', 'addToDictionary', 'openCard', 'closeCard', 'cardHover', 'toggleSummary', 'rewriteWithAI'] as const;
export type PortalActionName = (typeof FORWARDED)[number] | 'dismiss' | 'reposition';

export interface PortalAction {
  type: typeof PORTAL_ACTION_MSG;
  action: PortalActionName;
  args: unknown[];
  /** Target iframe (set by the top window). */
  ownerFrameId?: number;
}

const shift = (r: Rect, o: Point): Rect => ({ left: r.left + o.x, top: r.top + o.y, right: r.right + o.x, bottom: r.bottom + o.y });

/** Iframe side: what the top window must show, in top-viewport coordinates. */
export function buildPortalState(
  ui: { card: CardState | null; summaryOpen: boolean; anchor: Rect | null; matches: Match[]; text: string; status: Status; error: string },
  offset: Point,
  instance: string,
  seq: number,
): PortalState {
  return {
    type: PORTAL_STATE_MSG,
    instance,
    seq,
    card: ui.card && { match: ui.card.match, word: ui.card.word, rect: shift(ui.card.rect, offset) },
    summary: ui.summaryOpen && ui.anchor ? { anchor: shift(ui.anchor, offset), matches: ui.matches, text: ui.text, status: ui.status, error: ui.error } : null,
  };
}

/**
 * Top side: the remote view after `msg`; `undefined` = ignore it (an older message of the same engine
 * instance arriving late). An empty state from the frame being shown closes the view.
 */
export function applyPortalState(current: RemoteView | null, msg: PortalState, seen: Map<string, number>): RemoteView | null | undefined {
  if (msg.ownerFrameId === undefined || msg.seq <= (seen.get(msg.instance) ?? 0)) return undefined;
  seen.set(msg.instance, msg.seq);
  if (!msg.card && !msg.summary) return current && current.instance !== msg.instance ? undefined : null;
  return { ownerFrameId: msg.ownerFrameId, instance: msg.instance, seq: msg.seq, card: msg.card, summary: msg.summary };
}

/** Top side: UI actions of a mirrored card/summary, sent back to the iframe that owns the editor. */
export function createRemoteActions(ownerFrameId: number, send: (msg: PortalAction) => void): UIActions {
  const forward =
    (action: PortalActionName) =>
    (...args: unknown[]) =>
      send({ type: PORTAL_ACTION_MSG, action, args, ownerFrameId });
  const out = { closeSelection() {} } as Partial<UIActions>;
  for (const name of FORWARDED) (out as Record<string, unknown>)[name] = forward(name);
  return out as UIActions;
}

/** Iframe side: runs an action sent by the top window. Unknown names are ignored. */
export function runPortalAction(msg: PortalAction, actions: UIActions, extra: { dismiss(): void; reposition(): void }): boolean {
  if (msg.action === 'dismiss' || msg.action === 'reposition') {
    extra[msg.action]();
    return true;
  }
  if (!(FORWARDED as readonly string[]).includes(msg.action) || !Array.isArray(msg.args)) return false;
  (actions[msg.action] as (...args: unknown[]) => void)(...msg.args);
  return true;
}

type SendToFrame = (tabId: number, msg: unknown, frameId: number) => Promise<unknown>;

/**
 * Service worker: routes portal messages between a tab's frames; null when `msg` is not a portal message.
 * States only go up from a subframe to frame 0, actions only down from frame 0.
 */
export function routePortalMessage(
  msg: { type?: string; ownerFrameId?: number },
  sender: { tab?: { id?: number }; frameId?: number },
  sendToFrame: SendToFrame,
): Promise<{ ok: boolean }> | null {
  const tabId = sender.tab?.id;
  if (tabId === undefined) return null;
  const reply = (p: Promise<unknown>) => p.then((r) => ({ ok: (r as { ok?: boolean } | undefined)?.ok === true }), () => ({ ok: false }));
  if (msg?.type === PORTAL_STATE_MSG && sender.frameId) return reply(sendToFrame(tabId, { ...msg, ownerFrameId: sender.frameId }, 0));
  if (msg?.type === PORTAL_ACTION_MSG && sender.frameId === 0 && typeof msg.ownerFrameId === 'number' && msg.ownerFrameId > 0) {
    return reply(sendToFrame(tabId, msg, msg.ownerFrameId));
  }
  return null;
}
