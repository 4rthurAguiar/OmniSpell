import type { RewriteMode } from '../../shared/types.ts';
import { buildRewritePrompt } from './prompt.ts';
import { httpError, openAIDelta, readEventStream } from './stream.ts';
import type { RewriteProvider } from './types.ts';

/** Any OpenAI-compatible /chat/completions endpoint with stream: true (Ollama, LM Studio, Groq, OpenRouter). */
export class OpenAICompatibleProvider implements RewriteProvider {
  readonly name: string;
  private readonly url: string;
  private readonly model: string;
  private readonly apiKey: string;

  constructor(name: string, url: string, model: string, apiKey = '') {
    this.name = name;
    this.url = url;
    this.model = model;
    this.apiKey = apiKey;
  }

  async *rewrite(text: string, mode: RewriteMode, signal: AbortSignal): AsyncGenerator<string> {
    const { system, user } = buildRewritePrompt(text, mode);
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'X-Title': 'OmniSpell' };
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
    const res = await fetch(this.url, {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify({
        model: this.model,
        stream: true,
        temperature: 0.3,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    });
    if (!res.ok || !res.body) throw await httpError(res, this.name);
    for await (const payload of readEventStream(res.body, signal)) {
      const delta = openAIDelta(payload);
      if (delta === null) return;
      if (delta) yield delta;
    }
  }
}
