// Content engine, imported on demand by loader.ts the first time a checkable editor gets focus.
import { DEFAULT_SETTINGS, HOVER_DELAY_MS } from '../shared/constants';
import { deepActiveElement, findEditor } from '../shared/dom';
import { getSettings, isHostDisabled, onSettingsChanged, toggleInList } from '../shared/storage';
import { applyUserFilters, fixAllOrder, rebase } from '../shared/text';
import type { CheckRequest, CheckResponse, Match, Settings } from '../shared/types';
import { createAdapter, type EditorAdapter } from './editor-adapter';
import { createHighlighter, type Highlighter } from './highlighter';
import { mountUI, type UI } from './ui/mount';
import type { Status, UIActions } from './ui/store';

const HIDE_DELAY_MS = 300;

let settings: Settings = DEFAULT_SETTINGS;
let ui: UI;
const sessions = new Map<HTMLElement, Session>();
let active: Session | null = null;
let cardSession: Session | null = null;
let hoverTimer = 0;
let hideTimer = 0;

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

  constructor(el: HTMLElement) {
    this.el = el;
    this.adapter = createAdapter(el);
    this.highlighter = createHighlighter(this.adapter, ui.layer);
    this.text = this.adapter.getText();
    el.addEventListener('input', this.onInput);
    el.addEventListener('mousemove', this.onPointer);
    el.addEventListener('click', this.onPointer);
    el.addEventListener('blur', onBlur);
    this.schedule(0);
  }

  private onInput = () => {
    const next = this.adapter.getText();
    // Keep untouched underlines in place while the user types; the debounced check refreshes the rest.
    this.matches = rebase(this.matches, this.text, next);
    this.text = next;
    this.revision++;
    if (cardSession === this) closeCard();
    this.render();
    this.schedule(settings.debounceMs);
  };

  private onPointer = (e: MouseEvent) => {
    const match = this.highlighter.hitTest(e.clientX, e.clientY);
    const shown = ui.store.get().card?.match;
    clearTimeout(hoverTimer);
    if (match && match.id === shown?.id) return clearTimeout(hideTimer);
    if (match) {
      if (e.type === 'click') openCard(this, match);
      else hoverTimer = window.setTimeout(() => openCard(this, match), HOVER_DELAY_MS);
    } else if (shown) {
      scheduleHide();
    }
  };

  schedule(delay: number): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.check(), delay);
  }

  private async check(): Promise<void> {
    const revision = this.revision;
    const text = this.adapter.getText();
    if (!text.trim()) return this.setResult('done', []);
    this.status = 'checking';
    this.publish();
    let res: CheckResponse | undefined;
    try {
      res = await chrome.runtime.sendMessage<CheckRequest, CheckResponse>({ type: 'check', editorId: this.id, revision, text });
    } catch {
      res = { ok: false, revision, aborted: false, error: 'A extensão foi atualizada: recarregue a página.' };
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
    this.el.removeEventListener('input', this.onInput);
    this.el.removeEventListener('mousemove', this.onPointer);
    this.el.removeEventListener('click', this.onPointer);
    this.el.removeEventListener('blur', onBlur);
    this.highlighter.destroy();
    sessions.delete(this.el);
    if (active === this) active = null;
    if (cardSession === this) closeCard();
  }
}

function publishActive(): void {
  if (!active) return ui.store.set({ anchor: null, summaryOpen: false });
  ui.store.set({
    anchor: active.el.getBoundingClientRect(),
    status: active.status,
    error: active.error,
    matches: active.matches,
    text: active.text,
  });
}

function activate(el: HTMLElement): void {
  if (!isEnabledHere()) return;
  ui.ensureAttached();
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

function onFocusIn(): void {
  for (const s of sessions.values()) if (!s.el.isConnected) s.destroy();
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
    const card = ui.store.get().card;
    const rect = card && cardSession?.highlighter.rectOf(card.match);
    if (card && rect) ui.store.set({ card: { ...card, rect } });
  });
}

const actions: UIActions = {
  apply(match, replacement) {
    const session = cardSession ?? active;
    closeCard();
    session?.adapter.replace(match.offset, match.length, replacement);
  },
  fixAll() {
    const session = active;
    if (!session) return;
    ui.store.set({ summaryOpen: false });
    closeCard();
    // Highest offset first so earlier offsets stay valid while applying.
    for (const m of fixAllOrder(session.matches.filter((m) => m.replacements.length))) {
      session.adapter.replace(m.offset, m.length, m.replacements[0]);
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
    if (active) openCard(active, match);
  },
  closeCard,
  cardHover(inside) {
    if (inside) clearTimeout(hideTimer);
    else scheduleHide();
  },
  toggleSummary() {
    ui.store.set({ summaryOpen: !ui.store.get().summaryOpen });
  },
};

function onSettings(next: Settings): void {
  const recheck = next.language !== settings.language || next.apiUrl !== settings.apiUrl;
  settings = next;
  if (!isEnabledHere()) {
    for (const s of sessions.values()) s.destroy();
    closeCard();
    publishActive();
    return;
  }
  for (const s of sessions.values()) {
    if (recheck) s.schedule(0);
    else s.setMatches(applyUserFilters(s.matches, s.text, settings));
  }
  onFocusIn(); // picks the focused editor back up after re-enabling
}

export async function start(initial: HTMLElement): Promise<void> {
  settings = await getSettings();
  ui = mountUI(actions);
  onSettingsChanged(onSettings);
  document.addEventListener('focusin', onFocusIn, true);
  document.addEventListener(
    'mousedown',
    (e) => {
      if (e.target === ui.host) return; // clicks inside our shadow root are retargeted to the host
      closeCard();
      if (ui.store.get().summaryOpen) ui.store.set({ summaryOpen: false });
    },
    true,
  );
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape') return;
      closeCard();
      ui.store.set({ summaryOpen: false });
    },
    true,
  );
  addEventListener('scroll', reposition, { capture: true, passive: true });
  addEventListener('resize', reposition, { passive: true });
  if (initial.isConnected) activate(initial);
}

