import type { RewriteMode } from '../../shared/types.ts';

/** An AI engine that rewrites text, streaming the result as text deltas. */
export interface RewriteProvider {
  readonly name: string;
  rewrite(text: string, mode: RewriteMode, signal: AbortSignal): AsyncIterable<string>;
}
