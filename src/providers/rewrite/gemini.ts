import type { RewriteMode } from '../../shared/types.ts';
import { buildRewritePrompt } from './prompt.ts';
import { geminiDelta, httpError, readEventStream } from './stream.ts';
import type { RewriteProvider } from './types.ts';

/** Google Gemini API streamGenerateContent with alt=sse; the key goes in the x-goog-api-key header. */
export class GeminiProvider implements RewriteProvider {
  readonly name = 'Gemini';
  private readonly url: string;
  private readonly apiKey: string;

  /** `url` already has the model in it (see resolveRewriteConfig). */
  constructor(url: string, apiKey: string) {
    this.url = url;
    this.apiKey = apiKey;
  }

  async *rewrite(text: string, mode: RewriteMode, signal: AbortSignal): AsyncGenerator<string> {
    const { system, user } = buildRewritePrompt(text, mode);
    const res = await fetch(this.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'x-goog-api-key': this.apiKey },
      signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { temperature: 0.3 },
      }),
    });
    if (!res.ok || !res.body) throw await httpError(res, this.name);
    for await (const payload of readEventStream(res.body, signal)) {
      const delta = geminiDelta(payload);
      if (delta) yield delta;
    }
  }
}
