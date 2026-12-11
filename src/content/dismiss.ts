// Closes the in-page panels (summary, card, selection modal) when the user clicks anywhere outside the
// OmniSpell UI or presses Escape. Dependency-free so tests can drive it with jsdom.

export interface DismissHandlers {
  /** pointerdown outside the host element. */
  outside(event: PointerEvent): void;
  /** pointerdown inside the host element. */
  inside?(event: PointerEvent): void;
  escape(): void;
}

/** Whether an event's composed path (which crosses shadow roots) misses `host`. */
export function isOutside(event: Event, host: Element): boolean {
  return !event.composedPath().includes(host);
}

export function installDismiss(doc: Document, host: Element, handlers: DismissHandlers, signal: AbortSignal): void {
  // Capture + pointerdown: runs before the page's handlers and before the next click, so a click on an
  // underlined word closes the old card here and opens the new one in that click.
  doc.addEventListener('pointerdown', (e) => (isOutside(e, host) ? handlers.outside(e) : handlers.inside?.(e)), { capture: true, signal });
  doc.addEventListener('keydown', (e) => e.key === 'Escape' && handlers.escape(), { capture: true, signal });
}
