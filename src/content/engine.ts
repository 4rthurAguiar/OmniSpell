// Content engine, imported on demand by loader.ts when a checkable editor gets focus (or a selection check arrives).
import { CLOSE_SIDEPANEL_MSG, DEFAULT_SETTINGS, KEEP_SIDEPANEL_MSG, HOVER_DELAY_MS, OPEN_REWRITE_MSG } from '../shared/constants';
import { deepActiveElement, findEditor } from '../shared/dom';
import { getSettings, isHostDisabled, onSettingsChanged, toggleInList } from '../shared/storage';
import { applyUserFilters, fixAllOrder, rebase, segmentSentences } from '../shared/text';
import type { ApplyRewriteMessage, CheckRequest, CheckResponse, Match, Settings } from '../shared/types';
import { installDismiss } from './dismiss';
import { frameOffset } from './frame-offset';
import { PORTAL_ACTION_MSG, applyPortalState, buildPortalState, createRemoteActions, runPortalAction, type PortalAction, type PortalState } from './portal';
import { createAdapter, type EditorAdapter } from './editor-adapter';
import { createHighlighter, removeHighlightStyles, visibleRect, type Highlighter } from './highlighter';
import { mountUI, type UI } from './ui/mount';
import type { Status, UIActions } from './ui/store';

const HIDE_DELAY_MS = 300;
const CLEANUP_DELAY_MS = 200;

let settings: Settings = DEFAULT_SETTINGS;
let ui: UI;
let started: Promise<void> | null = null;
/** Aborting it removes every global listener added by the engine. */
let lifetime = new AbortController();
let pageObserver: MutationObserver | null = null;
const sessions = new Map<HTMLElement, Session>();
let active: Session | null = null;
let cardSession: Session | null = null;
let hoverTimer = 0;
let hideTimer = 0;
let cleanupTimer = 0;

// ---------- portal: an iframe's card/summary drawn by the top window (iframes clip what they paint) ----------

const inFrame = window !== window.top;
const PORTAL_RETRY_MSG_MS = 1000;
const PORTAL_RETRY_OFFSET_MS = 5000;
/** Iframe side: true while the top window draws our card/summary; false = render them here (fallback). */
let portal = inFrame;
let portalRetryAt = 0;
const portalInstance = crypto.randomUUID();
let portalSeq = 0;
let lastPortalKey = JSON.stringify({ card: null, summary: null });
let portalQueued = false;
/** Top side: last seq seen per iframe engine instance. */
const portalSeen = new Map<string, number>();

function schedulePortalPush(): void {
  if (!inFrame || portalQueued) return;
  if (!portal) {
    const s = ui.store.get();
    const open = !!s.card || (s.summaryOpen && !!s.anchor);
    if (!open || Date.now() < portalRetryAt) return;
  }
  portalQueued = true;
  queueMicrotask(() => {
    portalQueued = false;
    void pushPortal();
  });
}

async function pushPortal(): Promise<void> {
  const seq = ++portalSeq;
  const state = ui.store.get();
  const open = !!state.card || (state.summaryOpen && !!state.anchor);
  // Nothing open: no offset needed, so the message still goes out synchronously during pagehide.
  const offset = open ? await frameOffset(window) : { x: 0, y: 0 };
  if (seq !== portalSeq) return; // superseded by a newer push while awaiting frameOffset
  if (!offset) return fallbackToLocal(PORTAL_RETRY_OFFSET_MS);
  const msg = buildPortalState(state, offset, portalInstance, seq);
  const key = JSON.stringify({ card: msg.card, summary: msg.summary });
  if (key === lastPortalKey && portal) return;
  const res: { ok?: boolean } | undefined = await chrome.runtime.sendMessage(msg).catch(() => undefined);
  if (seq !== portalSeq) return;
  if (res?.ok) {
    lastPortalKey = key;
    if (!portal) {
      portal = true;
      ui.store.set({ portal: true });
    }
  } else if (open) {
    fallbackToLocal(PORTAL_RETRY_MSG_MS);
  }
}

/** The top window cannot show it right now (still loading, cross-origin parent not answering...): render locally and retry later. */
function fallbackToLocal(retryDelayMs: number): void {
  portal = false;
  lastPortalKey = '';
  portalRetryAt = Date.now() + retryDelayMs;
  if (ui.store.get().portal) ui.store.set({ portal: false });
}

function sendPortalAction(msg: PortalAction): void {
  const owner = msg.ownerFrameId;
  const drop = () => ui.store.get().remote?.ownerFrameId === owner && ui.store.set({ remote: null });
  chrome.runtime.sendMessage(msg).then((r?: { ok?: boolean }) => r?.ok || drop(), drop); // owner frame gone: no orphan card
}

/** Top side: asks the iframe that owns the mirrored card/summary to close or re-measure it. */
function remoteControl(action: 'dismiss' | 'reposition'): void {
  const remote = ui.store.get().remote;
  if (!remote) return;
  if (action === 'dismiss') ui.store.set({ remote: null });
  sendPortalAction({ type: PORTAL_ACTION_MSG, action, args: [], ownerFrameId: remote.ownerFrameId });
}

/** This frame's host and its ancestors' hosts: disabling the tab's site also covers its iframes. */
function pageHosts(): string[] {
  const ancestors = Array.from(location.ancestorOrigins ?? [], (o) => {
    try {
      return new URL(o).hostname;
    } catch {
      return '';
    }
  });
  return [location.hostname, ...ancestors];
}

const isEnabledHere = () => settings.enabled && !isHostDisabled(settings, pageHosts());
const extensionAlive = () => !!chrome.runtime?.id;

/** State of one monitored editor: unique editorId, edit revision, last known text and matches. */
class Session {
  readonly id = crypto.randomUUID();
  readonly el: HTMLElement;
  readonly adapter: EditorAdapter;
  readonly highlighter: Highlighter;
  revision = 0;
  text: string;
  matches: Match[] = [];
  status: Status = 'idle';
  error = '';
  private timer = 0;
  private pointerFrame = 0;
  private lastPointer: MouseEvent | null = null;
  private readonly resize = new ResizeObserver(() => reposition());
  /** contenteditable content changed by the page itself (no input event): drafts loaded, collaborators... */
  private readonly mutations = new MutationObserver(() => this.onInput());

  constructor(el: HTMLElement) {
    this.el = el;
    this.adapter = createAdapter(el);
    this.highlighter = createHighlighter(this.adapter, ui.layer);
    this.text = this.adapter.getText();
    el.addEventListener('input', this.onInput);
    el.addEventListener('mousemove', this.onMouseMove);
    el.addEventListener('mouseleave', this.onMouseLeave);
    el.addEventListener('click', this.onClick);
    el.addEventListener('blur', onBlur);
    this.resize.observe(el);
    if (!(el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement)) {
      this.mutations.observe(el, { characterData: true, childList: true, subtree: true });
    }
    this.schedule(0);
  }

  private onInput = () => {
    const next = this.adapter.getText();
    if (next === this.text) return;
    // Keep untouched underlines in place while the user types; the debounced check refreshes the rest.
    this.matches = rebase(this.matches, this.text, next);
    this.text = next;
    this.revision++;
    if (cardSession === this) closeCard();
    this.render();
    this.schedule(settings.debounceMs);
  };

  // mousemove is throttled to one hit-test per animation frame.
  private onMouseMove = (e: MouseEvent) => {
    this.lastPointer = e;
    if (this.pointerFrame) return;
    this.pointerFrame = requestAnimationFrame(() => {
      this.pointerFrame = 0;
      if (this.lastPointer) this.pointerAt(this.lastPointer.clientX, this.lastPointer.clientY, false);
    });
  };

  private onClick = (e: MouseEvent) => this.pointerAt(e.clientX, e.clientY, true);

  private onMouseLeave = () => {
    clearTimeout(hoverTimer);
    if (cardSession === this) scheduleHide();
  };

  private pointerAt(x: number, y: number, immediate: boolean): void {
    const match = this.highlighter.hitTest(x, y);
    const shown = ui.store.get().card?.match;
    clearTimeout(hoverTimer);
    if (match && match.id === shown?.id) return clearTimeout(hideTimer);
    if (match) {
      if (immediate) openCard(this, match);
      else hoverTimer = window.setTimeout(() => openCard(this, match), HOVER_DELAY_MS);
    } else if (shown) {
      scheduleHide();
    }
  }

  schedule(delay: number): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.check(), delay);
  }

  private async check(): Promise<void> {
    if (!extensionAlive()) return teardown(); // extension reloaded/updated: this script is orphaned
    const revision = this.revision;
    const text = this.adapter.getText();
    if (!text.trim()) return this.setResult('done', []);
    this.status = 'checking';
    this.publish();
    let res: CheckResponse | undefined;
    try {
      res = await chrome.runtime.sendMessage<CheckRequest, CheckResponse>({ type: 'check', editorId: this.id, revision, text });
    } catch {
      if (!extensionAlive()) return teardown();
      res = { ok: false, revision, aborted: false, error: 'Falha ao contatar a extensão.' };
    }
    // Discard responses for an older revision: the user kept typing and a newer check is scheduled.
    if (!res || res.revision < this.revision || !sessions.has(this.el)) return;
    if (res.ok) {
      this.text = text;
      this.setResult('done', res.matches);
    } else if (!res.aborted) {
      this.status = 'error';
      this.error = res.error;
      this.publish();
    }
  }

  private setResult(status: Status, matches: Match[]): void {
    this.status = status;
    this.error = '';
    this.setMatches(matches);
  }

  setMatches(matches: Match[]): void {
    this.matches = matches;
    this.highlighter.render(matches);
    this.publish();
  }

  private render(): void {
    this.highlighter.render(this.matches);
    this.publish();
  }

  private publish(): void {
    if (this === active) publishActive();
  }

  destroy(): void {
    clearTimeout(this.timer);
    cancelAnimationFrame(this.pointerFrame);
    this.resize.disconnect();
    this.mutations.disconnect();
    this.el.removeEventListener('input', this.onInput);
    this.el.removeEventListener('mousemove', this.onMouseMove);
    this.el.removeEventListener('mouseleave', this.onMouseLeave);
    this.el.removeEventListener('click', this.onClick);
    this.el.removeEventListener('blur', onBlur);
    this.highlighter.destroy();
    sessions.delete(this.el);
    if (active === this) {
      active = null;
      publishActive();
    }
    if (cardSession === this) closeCard();
  }
}

function publishActive(): void {
  // Anchor = visible part of the editor, so the badge follows scrolling containers and hides when clipped.
  const anchor = active && visibleRect(active.el);
  if (!active || !anchor) return ui.store.set({ anchor: null, summaryOpen: false });
  ui.store.set({ anchor, status: active.status, error: active.error, matches: active.matches, text: active.text });
}

function activate(el: HTMLElement): void {
  if (!isEnabledHere()) return;
  ui.ensureAttached(el);
  let session = sessions.get(el);
  if (!session) {
    session = new Session(el);
    sessions.set(el, session);
  }
  if (active !== session) {
    active = session;
    ui.store.set({ summaryOpen: false });
  }
  publishActive();
}

function destroyDisconnected(): void {
  for (const s of sessions.values()) if (!s.el.isConnected) s.destroy();
}

function onFocusIn(): void {
  destroyDisconnected();
  const el = findEditor(deepActiveElement());
  if (el) activate(el);
}

function onBlur(): void {
  // Focus may only be moving inside the editor (or the page may refocus it): check a bit later.
  setTimeout(() => {
    const focused = deepActiveElement();
    if (active && !(focused && active.el.contains(focused))) {
      active = null;
      publishActive();
    }
  }, 150);
}

function openCard(session: Session, match: Match): void {
  const rect = session.highlighter.rectOf(match);
  if (!rect) return;
  ui.ensureAttached(session.el);
  clearTimeout(hideTimer);
  cardSession = session;
  ui.store.set({ card: { match, rect, word: session.text.slice(match.offset, match.offset + match.length) } });
}

function closeCard(): void {
  clearTimeout(hoverTimer);
  clearTimeout(hideTimer);
  cardSession = null;
  if (ui.store.get().card) ui.store.set({ card: null });
}

function scheduleHide(): void {
  clearTimeout(hideTimer);
  hideTimer = window.setTimeout(closeCard, HIDE_DELAY_MS);
}

let repositionQueued = false;
function reposition(): void {
  if (repositionQueued) return;
  repositionQueued = true;
  requestAnimationFrame(() => {
    repositionQueued = false;
    for (const s of sessions.values()) s.highlighter.sync();
    if (active) publishActive();
    remoteControl('reposition'); // top window scrolled/resized: the iframe re-sends its rects
    const card = ui.store.get().card;
    if (!card || !cardSession) return;
    const rect = cardSession.highlighter.rectOf(card.match);
    const visible = visibleRect(cardSession.el);
    // Close the card once its underline scrolls out of the editor's visible area.
    if (!rect || !visible || rect.bottom < visible.top || rect.top > visible.bottom) closeCard();
    else ui.store.set({ card: { ...card, rect } });
  });
}

async function applyEdit(session: Session, offset: number, length: number, replacement: string): Promise<void> {
  const ok = await session.adapter.replace(offset, length, replacement);
  if (!ok) {
    console.warn('[OmniSpell] the editor did not accept the correction; rechecking');
    session.schedule(0);
  }
}

const actions: UIActions = {
  apply(match, replacement) {
    const session = cardSession ?? active;
    closeCard();
    if (session) void applyEdit(session, match.offset, match.length, replacement);
  },
  async fixAll() {
    const session = active;
    if (!session) return;
    ui.store.set({ summaryOpen: false });
    closeCard();
    // Highest offset first so earlier offsets stay valid while applying.
    for (const m of fixAllOrder(session.matches.filter((m) => m.replacements.length))) {
      await applyEdit(session, m.offset, m.length, m.replacements[0]);
    }
  },
  ignoreRule(match) {
    closeCard();
    // The storage change listener removes the matches from every editor.
    void toggleInList('ignoredRules', match.ruleId, true);
  },
  addToDictionary(word) {
    closeCard();
    void toggleInList('dictionary', word, true);
  },
  openCard(match) {
    // From the summary list: the card replaces the summary instead of stacking on it.
    ui.store.set({ summaryOpen: false });
    if (active) openCard(active, match);
  },
  closeCard,
  cardHover(inside) {
    if (inside) clearTimeout(hideTimer);
    else scheduleHide();
  },
  toggleSummary() {
    ui.ensureAttached(active?.el);
    ui.store.set({ summaryOpen: !ui.store.get().summaryOpen });
  },
  closeSelection() {
    ui.store.set({ selection: null });
  },
  rewriteWithAI(match) {
    const session = (match && cardSession) || active;
    closeCard();
    ui.store.set({ summaryOpen: false });
    if (!session) return;
    let offset = 0;
    let text = session.text;
    if (match) {
      // Rewrite just the sentence that contains the issue.
      const sentence = segmentSentences(text).find((s) => match.offset >= s.start && match.offset < s.start + s.text.length);
      if (sentence) {
        offset = sentence.start;
        text = sentence.text.trimEnd();
      }
    }
    if (!text.trim()) return;
    void chrome.runtime.sendMessage({ type: OPEN_REWRITE_MSG, text, editorId: session.id, offset }).catch(() => {});
  },
};

/** Side panel "Aplicar no campo": replaces the original text with the rewrite in the source editor. */
async function applyRewrite(msg: ApplyRewriteMessage): Promise<{ ok: boolean; error?: string }> {
  let session = [...sessions.values()].find((s) => s.id === msg.editorId) ?? active;
  if (!session) {
    const el = findEditor(deepActiveElement());
    if (el) activate(el);
    session = active;
  }
  if (!session) return { ok: false, error: 'Clique no campo de origem e tente de novo.' };
  const text = session.adapter.getText();
  let index = msg.offset !== undefined && text.startsWith(msg.original, msg.offset) ? msg.offset : -1;
  if (index < 0) {
    // The field changed since: use the occurrence closest to where the text was.
    const near = msg.offset ?? 0;
    for (let i = text.indexOf(msg.original); i >= 0; i = text.indexOf(msg.original, i + 1)) {
      if (index < 0 || Math.abs(i - near) < Math.abs(index - near)) index = i;
    }
  }
  if (index < 0) return { ok: false, error: 'O texto original não foi encontrado no campo (ele foi editado?).' };
  const ok = await session.adapter.replace(index, msg.original.length, msg.text);
  return ok ? { ok } : { ok, error: 'O editor recusou a alteração.' };
}

function onSettings(next: Settings): void {
  const recheck = next.language !== settings.language || next.apiUrl !== settings.apiUrl;
  settings = next;
  if (!isEnabledHere()) {
    destroyAllSessions();
    return;
  }
  for (const s of sessions.values()) {
    if (recheck) s.schedule(0);
    else s.setMatches(applyUserFilters(s.matches, s.text, settings));
  }
  onFocusIn(); // picks the focused editor back up after re-enabling
}

function destroyAllSessions(): void {
  for (const s of [...sessions.values()]) s.destroy();
  active = null;
  closeCard();
  publishActive();
}

/** Removes everything the engine added (listeners, observers, highlights, overlays, UI). */
function teardown(): void {
  if (!started) return;
  destroyAllSessions();
  lifetime.abort();
  lifetime = new AbortController();
  pageObserver?.disconnect();
  pageObserver = null;
  clearTimeout(cleanupTimer);
  removeHighlightStyles();
  ui.destroy();
  started = null;
}

function init(): Promise<void> {
  return (started ??= (async () => {
    settings = await getSettings();
    ui = mountUI(actions, (owner) => createRemoteActions(owner, sendPortalAction));
    const signal = lifetime.signal;
    const unsubscribe = onSettingsChanged(onSettings);
    signal.addEventListener('abort', unsubscribe);
    if (inFrame) {
      // Card/summary changes are mirrored to the top window (teardown/pagehide close them: an empty state).
      ui.store.set({ portal });
      const unsubscribePortal = ui.store.subscribe(schedulePortalPush);
      signal.addEventListener('abort', unsubscribePortal);
    }

    document.addEventListener('focusin', onFocusIn, { capture: true, signal });
    installDismiss(
      document,
      ui.host,
      {
        outside(e) {
          closeCard();
          if (ui.store.get().summaryOpen) ui.store.set({ summaryOpen: false });
          remoteControl('dismiss');
          // Primary button only: a right-click opens the context menu ("Reformular com IA"), not a dismissal.
          if (e.button === 0) chrome.runtime.sendMessage({ type: CLOSE_SIDEPANEL_MSG }).catch(() => {});
        },
        inside() {
          // The page takes focus from the side panel; this click may be "Reformular com IA", which reuses the panel.
          chrome.runtime.sendMessage({ type: KEEP_SIDEPANEL_MSG }).catch(() => {});
        },
        escape() {
          closeCard();
          ui.store.set({ summaryOpen: false, selection: null });
          remoteControl('dismiss');
        },
      },
      signal,
    );
    // Capturing scroll on window also receives scrolls of every ancestor container.
    addEventListener('scroll', reposition, { capture: true, passive: true, signal });
    addEventListener('resize', reposition, { passive: true, signal });
    // bfcache: drop overlays/highlights when the page is hidden, pick the focused editor up when restored.
    addEventListener('pagehide', destroyAllSessions, { signal });
    addEventListener('pageshow', (e) => e.persisted && onFocusIn(), { signal });

    // Editors removed by the page (SPA navigation, closed dialogs...) are cleaned up shortly after.
    pageObserver = new MutationObserver((records) => {
      if (!sessions.size || !records.some((r) => r.removedNodes.length)) return;
      clearTimeout(cleanupTimer);
      cleanupTimer = window.setTimeout(destroyDisconnected, CLEANUP_DELAY_MS);
    });
    pageObserver.observe(document.documentElement, { childList: true, subtree: true });
  })());
}

/** Entry point used by loader.ts when an editor gets focus. Safe to call more than once. */
export async function start(editor: HTMLElement): Promise<void> {
  await init();
  if (editor.isConnected) activate(editor);
}

/** Entry point for the side panel's "Aplicar no campo". */
export async function applyRewriteMessage(msg: ApplyRewriteMessage): Promise<{ ok: boolean; error?: string }> {
  await init();
  return applyRewrite(msg);
}

/** Top window: shows (or hides) the card/summary an iframe sent through the service worker. */
export async function portalState(msg: PortalState): Promise<{ ok: boolean }> {
  await init();
  ui.ensureAttached();
  const next = applyPortalState(ui.store.get().remote, msg, portalSeen);
  if (next !== undefined) ui.store.set({ remote: next });
  return { ok: true };
}

/** Iframe: an action taken on our card/summary in the top window (apply, fix all, ignore...). */
export async function portalAction(msg: PortalAction): Promise<{ ok: boolean }> {
  await init();
  const ok = runPortalAction(msg, actions, {
    dismiss() {
      closeCard();
      ui.store.set({ summaryOpen: false });
    },
    reposition() {
      lastPortalKey = ''; // same rects in our frame, but the frame itself moved in the top window
      schedulePortalPush();
    },
  });
  return { ok };
}

/** Shows the in-page selection check modal (used when chrome.sidePanel is unavailable). */
export async function checkSelection(text: string): Promise<void> {
  await init();
  ui.ensureAttached();
  ui.store.set({ selection: text });
}
