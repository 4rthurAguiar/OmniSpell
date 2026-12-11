// Closes the side panel when the user clicks outside it (the panel's window loses focus), presses Escape,
// or a page reports a click outside the OmniSpell UI (close-sidepanel message, relayed by the worker).
import { CLOSE_SIDEPANEL_MSG, KEEP_SIDEPANEL_MSG } from '../shared/constants.ts';

/** Blur right after opening comes from the opening itself, not from the user. */
export const OPEN_GRACE_MS = 350;
export const BLUR_CONFIRM_MS = 60;
export const MESSAGE_GRACE_MS = 400;

type MessageEvent = Pick<typeof chrome.runtime.onMessage, 'addListener'>;
type CloseMessage = { type?: string; windowId?: number };

export interface AutoClose {
  /** Call when the panel opens or shows a new request: restarts the grace period and takes focus. */
  opened(): void;
  /** While `work` runs (e.g. "Aplicar no campo" focusing the page), losing focus does not close the panel. */
  hold<T>(work: Promise<T>): Promise<T>;
  /** Restrict close-sidepanel messages to clicks in this browser window. */
  setWindowId(id: number | undefined): void;
}

export function installAutoClose(win: Window, onMessage: MessageEvent | null, now: () => number = Date.now): AutoClose {
  let openedAt = now();
  let generation = 0; // bumped by every (re)open, so a pending blur check knows it is stale
  let held = 0;
  const touch = () => {
    openedAt = now();
    generation++;
  };
  let windowId: number | undefined;
  const close = () => win.close();

  win.addEventListener('blur', () => {
    if (now() - openedAt < OPEN_GRACE_MS) return;
    const at = generation;
    // Focus moving between controls inside the panel never blurs the window; this double-checks it. A
    // reopen or a keep-sidepanel arriving meanwhile (click inside the OmniSpell UI) also cancels it.
    win.setTimeout(() => at === generation && !held && !win.document.hasFocus() && close(), BLUR_CONFIRM_MS);
  });
  win.addEventListener('keydown', (e) => e.key === 'Escape' && close());
  onMessage?.addListener((msg: CloseMessage, sender) => {
    if (msg?.type === KEEP_SIDEPANEL_MSG) touch();
    if (msg?.type !== CLOSE_SIDEPANEL_MSG || held || now() - openedAt <= MESSAGE_GRACE_MS) return;
    const from = msg.windowId ?? sender?.tab?.windowId;
    if (windowId === undefined || from === undefined || from === windowId) close();
  });

  return {
    opened() {
      touch();
      win.focus();
    },
    async hold(work) {
      held++;
      try {
        return await work;
      } finally {
        held--;
        touch(); // the focus change the work caused is not a click outside
      }
    },
    setWindowId(id) {
      windowId = id;
    },
  };
}
