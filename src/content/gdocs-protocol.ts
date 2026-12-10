// Message protocol between the Google Docs MAIN-world script and the ISOLATED-world bridge.
// Dependency-free so tests can run it directly.

export const GDOCS_ORIGIN = 'https://docs.google.com';
export const BRIDGE_SOURCE = 'omnispell-gdocs';
/** Handshake: the bridge writes the extension id here, since MAIN-world scripts cannot read chrome.runtime.id. */
export const EXT_ID_ATTR = 'data-omnispell-ext-id';
/** Longest text handed to the checker (the public LanguageTool API is rate limited). */
export const MAX_DOC_CHARS = 20_000;

export type BridgeMessage =
  | { source: typeof BRIDGE_SOURCE; to: 'main'; type: 'extract'; id: string }
  | { source: typeof BRIDGE_SOURCE; to: 'isolated'; type: 'extract-result'; id: string; ok: boolean; text?: string; error?: string };

/** The parts of a MessageEvent the validator looks at. */
export interface BridgeEventLike {
  source: unknown;
  origin: string;
  data: unknown;
}

/**
 * Returns the message only when it comes from this same window on https://docs.google.com, carries our
 * marker, is addressed to `to` and is well formed; anything else (other frames, other origins, page
 * scripts posting look-alike objects with missing fields) is ignored.
 */
export function readBridgeMessage(event: BridgeEventLike, win: unknown, to: 'main' | 'isolated'): BridgeMessage | null {
  if (event.source !== win || event.origin !== GDOCS_ORIGIN) return null;
  const d = event.data as Record<string, unknown> | null;
  if (!d || typeof d !== 'object' || d.source !== BRIDGE_SOURCE || d.to !== to || typeof d.id !== 'string' || !d.id) return null;
  if (to === 'main') return d.type === 'extract' ? (d as BridgeMessage) : null;
  const wellFormed =
    d.type === 'extract-result' &&
    typeof d.ok === 'boolean' &&
    (d.text === undefined || typeof d.text === 'string') &&
    (d.error === undefined || typeof d.error === 'string');
  return wellFormed ? (d as BridgeMessage) : null;
}
