import { REWRITE_PORT } from './constants';
import type { RewriteConfig, RewriteMode, RewriteStreamEvent, RewriteStreamRequest } from './types';

export interface RewriteHandlers {
  onChunk(delta: string): void;
  onDone(): void;
  onError(message: string): void;
}

/**
 * Streams a rewrite through a persistent port to the service worker (avoids MV3 message timeouts).
 * Returns cancel(): disconnecting the port aborts the provider request in the service worker.
 */
export function streamRewrite(text: string, mode: RewriteMode, handlers: RewriteHandlers, config?: RewriteConfig): () => void {
  const port = chrome.runtime.connect({ name: REWRITE_PORT });
  let finished = false;
  const finish = () => {
    finished = true;
    port.disconnect();
  };
  port.onMessage.addListener((event: RewriteStreamEvent) => {
    if (event.type === 'chunk') handlers.onChunk(event.delta);
    else if (event.type === 'done') {
      finish();
      handlers.onDone();
    } else {
      finish();
      handlers.onError(event.message);
    }
  });
  port.onDisconnect.addListener(() => {
    if (!finished) handlers.onError('A conexão com a extensão foi interrompida.');
    finished = true;
  });
  port.postMessage({ type: 'start', text, mode, config } satisfies RewriteStreamRequest);
  return () => {
    if (!finished) finish();
  };
}
