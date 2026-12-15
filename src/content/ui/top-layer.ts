// Keeps OmniSpell's floating UI above every page layer:
// 1. Popover API (popover="manual" + showPopover()) puts the overlay container in the browser's Top Layer,
//    above every z-index (even 2147483647), stacking context, transform, and overflow clip.
// 2. When the page has an open modal <dialog> (which makes elements outside it inert) or a fullscreen
//    container, the host attaches inside it so the UI remains both visible and interactive.

const NON_CONTAINER_TAGS = new Set(['IFRAME', 'VIDEO', 'AUDIO', 'IMG', 'CANVAS', 'EMBED', 'OBJECT', 'INPUT', 'TEXTAREA', 'SELECT']);

function matchesSafe(el: Element, selector: string): boolean {
  try {
    return el.matches(selector);
  } catch {
    return false;
  }
}

function isModalDialog(el: Element): el is HTMLDialogElement {
  if (el.tagName !== 'DIALOG') return false;
  // Standard :modal check; fallback for environments (like jsdom) without :modal selector support.
  if (matchesSafe(el, ':modal')) return true;
  return false;
}

/** Walks up from `el` across open shadow roots to find an enclosing modal <dialog>. */
function closestModalDialog(el: Element | null | undefined): Element | null {
  for (let cur: Element | null = el ?? null; cur; ) {
    if (isModalDialog(cur)) return cur;
    cur = cur.parentElement ?? ((cur.parentNode as ShadowRoot | null)?.host ?? null);
  }
  return null;
}

/** Deepest activeElement, descending into open shadow roots. */
function deepActive(doc: Document): Element | null {
  let el = doc.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

/** Finds the last open modal <dialog> in `doc` (fast path; avoids walking the whole DOM). */
function findLastModalDialog(doc: Document): Element | null {
  try {
    const modals = doc.querySelectorAll('dialog:modal');
    if (modals.length) return modals[modals.length - 1];
  } catch {
    // Environments (like jsdom) that do not support the :modal pseudo-class.
  }
  return null;
}

/** Where <spellcheck-ext-root> should live so it is never hidden by fullscreen or made inert by a modal <dialog>. */
export function resolveHostContainer(doc: Document, target?: Element | null): Element {
  let fs = doc.fullscreenElement;
  while (fs?.shadowRoot?.fullscreenElement) fs = fs.shadowRoot.fullscreenElement;
  if (fs && !NON_CONTAINER_TAGS.has(fs.tagName)) return fs;
  const targetModal = closestModalDialog(target) ?? closestModalDialog(deepActive(doc));
  if (targetModal) return targetModal;
  const activeModal = findLastModalDialog(doc);
  if (activeModal) return activeModal;
  return doc.documentElement;
}

export function isPopoverOpen(el: HTMLElement): boolean {
  return matchesSafe(el, ':popover-open');
}

/**
 * Promotes `el` into the browser's Top Layer using `popover="manual"`.
 * When `bringToFront` is true and it is already open, hides and re-shows it so it becomes the
 * topmost entry in the Top Layer stack (above any dialog/popover opened after ours).
 */
export function promoteTopLayer(el: HTMLElement, bringToFront: boolean): boolean {
  const pop = el as HTMLElement & { showPopover?: () => void; hidePopover?: () => void };
  if (typeof pop.showPopover !== 'function') return false;
  if (el.getAttribute('popover') !== 'manual') el.setAttribute('popover', 'manual');
  const open = isPopoverOpen(el);
  if (open && !bringToFront) return true;
  if (open && typeof pop.hidePopover === 'function') {
    try {
      pop.hidePopover();
    } catch {
      // ignore: element may already be closing or disconnected
    }
  }
  try {
    pop.showPopover();
    return true;
  } catch {
    return false;
  }
}

/** Removes `el` from the Top Layer when no OmniSpell overlay is visible. */
export function demoteTopLayer(el: HTMLElement): void {
  const pop = el as HTMLElement & { hidePopover?: () => void };
  if (typeof pop.hidePopover !== 'function' || !isPopoverOpen(el)) return;
  try {
    pop.hidePopover();
  } catch {
    // ignore
  }
}
