// Offset of a frame's viewport inside the top window's viewport, so a frame can ask the top window to draw
// its card/summary (an iframe cannot paint outside its own box). Only coordinates cross frames, never text.

export interface Point {
  x: number;
  y: number;
}

const TAG = 'omnispell-frame-offset';
const ASK_TIMEOUT_MS = 500;

/** Content-box origin of an <iframe> in its own window's viewport (border and padding included). */
function contentOrigin(frame: Element, win: Window): Point {
  const r = frame.getBoundingClientRect();
  const cs = win.getComputedStyle(frame);
  const px = (v: string) => parseFloat(v) || 0;
  return { x: r.left + px(cs.borderLeftWidth) + px(cs.paddingLeft), y: r.top + px(cs.borderTopWidth) + px(cs.paddingTop) };
}

/** Walks frameElement up to the top window; null when an ancestor is cross-origin. */
export function sameOriginOffset(win: Window): Point | null {
  let x = 0;
  let y = 0;
  try {
    for (let w = win; w !== w.top; w = w.parent) {
      const frame = w.frameElement;
      if (!frame) return null;
      const o = contentOrigin(frame, w.parent);
      x += o.x;
      y += o.y;
    }
  } catch {
    return null; // SecurityError reading a cross-origin parent
  }
  return { x, y };
}

/** Same-origin walk, else asks the parent frame (whose loader answers) by postMessage; null if nobody answers. */
export function frameOffset(win: Window = window, timeoutMs = ASK_TIMEOUT_MS): Promise<Point | null> {
  if (win === win.top) return Promise.resolve({ x: 0, y: 0 });
  const same = sameOriginOffset(win);
  if (same) return Promise.resolve(same);
  return new Promise((resolve) => {
    const id = Math.random().toString(36).slice(2);
    const done = (p: Point | null) => {
      win.removeEventListener('message', onMessage);
      clearTimeout(timer);
      resolve(p);
    };
    const onMessage = (e: MessageEvent) => {
      const d = e.data;
      if (e.source !== win.parent || d?.source !== TAG || d.type !== 'offset' || d.id !== id) return;
      done(Number.isFinite(d.x) && Number.isFinite(d.y) ? { x: d.x, y: d.y } : null);
    };
    win.addEventListener('message', onMessage);
    const timer = setTimeout(() => done(null), timeoutMs);
    win.parent.postMessage({ source: TAG, type: 'ask', id }, '*');
  });
}

/** Finds the <iframe>/<frame> whose contentWindow is `source`, searching light DOM first and then open shadow roots. */
export function findFrameForWindow(root: Document | ShadowRoot, source: MessageEventSource): Element | null {
  for (const el of root.querySelectorAll('iframe, frame')) {
    if ((el as HTMLIFrameElement).contentWindow === source) return el;
  }
  for (const el of root.querySelectorAll('*')) {
    if (!el.shadowRoot) continue;
    const nested = findFrameForWindow(el.shadowRoot, source);
    if (nested) return nested;
  }
  return null;
}

/** Installed in every frame by the loader: tells a child frame where it is in the top viewport. */
export function answerOffsetRequests(win: Window = window): void {
  win.addEventListener('message', async (e) => {
    const d = e.data;
    if (d?.source !== TAG || d.type !== 'ask' || typeof d.id !== 'string' || !e.source) return;
    const frame = findFrameForWindow(win.document, e.source);
    if (!frame) return;
    const own = await frameOffset(win);
    if (!own) return; // the child times out and renders locally
    const o = contentOrigin(frame, win);
    (e.source as Window).postMessage({ source: TAG, type: 'offset', id: d.id, x: own.x + o.x, y: own.y + o.y }, '*');
  });
}
