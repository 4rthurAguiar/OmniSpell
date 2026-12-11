import { GEMINI_DEFAULT_MODEL, isRetiredGeminiModel } from '../../shared/rewrite-migration.ts';
import type { RewriteMode } from '../../shared/types.ts';
import { buildRewritePrompt } from './prompt.ts';
import { geminiDelta, httpError, readEventStream } from './stream.ts';
import type { RewriteProvider } from './types.ts';

export const EMPTY_OUTPUT_MESSAGE = 'O provedor não retornou texto (possível filtro de conteúdo).';

/**
 * Model to retry with after an HTTP 404: the one Google's error recommends ("...use models/gemini-x..."),
 * or the current default when the failed model is a retired one; null when there is nothing better to try.
 */
export function replacementModel(tried: string, errorBody: string): string | null {
  for (const m of errorBody.matchAll(/models\/(gemini-[a-z0-9.-]+)/gi)) {
    const model = m[1].replace(/[.-]+$/, ''); // "...use models/gemini-3.5-flash-lite." ends a sentence
    if (model.toLowerCase() !== tried.toLowerCase()) return model;
  }
  return isRetiredGeminiModel(tried) && tried !== GEMINI_DEFAULT_MODEL ? GEMINI_DEFAULT_MODEL : null;
}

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
    const request = (url: string) =>
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'x-goog-api-key': this.apiKey },
        signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: { temperature: 0.3 },
        }),
      });

    let res = await request(this.url);
    const tried = this.url.match(/models\/([^:/?]+)/)?.[1];
    if (res.status === 404 && tried) {
      // Model retired or renamed: retry once with the model the API points to.
      const next = replacementModel(tried, await res.clone().text().catch(() => ''));
      if (next) res = await request(this.url.replace(`models/${tried}`, `models/${next}`));
    }
    if (!res.ok || !res.body) throw await httpError(res, this.name);

    let produced = 0;
    let last = '';
    for await (const payload of readEventStream(res.body, signal)) {
      last = payload;
      const delta = geminiDelta(payload);
      produced += delta.length;
      if (delta) yield delta;
    }
    if (!produced && !signal.aborted) {
      let reason = '';
      try {
        const json = JSON.parse(last);
        reason = json.promptFeedback?.blockReason ?? json.candidates?.[0]?.finishReason ?? '';
      } catch {
        // no payload at all
      }
      throw new Error(reason && reason !== 'STOP' ? `${EMPTY_OUTPUT_MESSAGE.slice(0, -2)}: ${reason}).` : EMPTY_OUTPUT_MESSAGE);
    }
  }
}
