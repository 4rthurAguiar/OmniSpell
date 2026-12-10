// Incremental parser for streamed LLM responses: Server-Sent Events ("data: ..." lines) and NDJSON lines.

/** Feed decoded text chunks of any size; get back complete event payloads (the "data" of each event). */
export function createEventParser() {
  let buffer = '';
  let data: string[] = [];
  const out: string[] = [];

  const line = (l: string) => {
    if (l === '') {
      if (data.length) out.push(data.join('\n')); // blank line ends an SSE event
      data = [];
    } else if (l.startsWith('data:')) {
      data.push(l.slice(5).replace(/^ /, ''));
    } else if (l.startsWith('{')) {
      out.push(l); // NDJSON (e.g. Ollama's native API): one JSON object per line
    }
    // ":" comments (keep-alives) and event:/id:/retry: fields are ignored
  };

  return {
    push(chunk: string): string[] {
      buffer += chunk;
      // A trailing "\r" may be the first half of "\r\n": keep it in the buffer until the next chunk.
      const lines = buffer.split(/\r\n|\n|\r(?!$)/);
      buffer = lines.pop()!;
      lines.forEach(line);
      return out.splice(0);
    },
    /** Call at end of stream: emits a last event that was not followed by a blank line. */
    flush(): string[] {
      if (buffer) line(buffer.replace(/\r$/, ''));
      buffer = '';
      line('');
      return out.splice(0);
    },
  };
}

/** Reads a fetch body as event payloads; decodes UTF-8 across chunk boundaries; stops on abort. */
export async function* readEventStream(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  const parser = createEventParser();
  const onAbort = () => void reader.cancel().catch(() => {});
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    for (;;) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      yield* parser.push(decoder.decode(value, { stream: true }));
    }
    signal?.throwIfAborted(); // a cancelled reader ends like a finished one
    yield* parser.push(decoder.decode());
    yield* parser.flush();
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

/** Text delta of an OpenAI-compatible chunk (Groq, OpenRouter, Ollama /v1, LM Studio); null = stream finished. */
export function openAIDelta(payload: string): string | null {
  if (payload.trim() === '[DONE]') return null;
  const json = JSON.parse(payload);
  if (json.error) throw new Error(typeof json.error === 'string' ? json.error : (json.error.message ?? 'Erro do provedor'));
  const choice = json.choices?.[0];
  // Ollama's native NDJSON uses { message: { content }, done }.
  return choice?.delta?.content ?? choice?.message?.content ?? json.message?.content ?? '';
}

/** Text delta of a Gemini streamGenerateContent (alt=sse) chunk. */
export function geminiDelta(payload: string): string {
  const json = JSON.parse(payload);
  if (json.error) throw new Error(json.error.message ?? 'Erro do Gemini');
  const parts: { text?: string }[] = json.candidates?.[0]?.content?.parts ?? [];
  return parts.map((p) => p.text ?? '').join('');
}

/** Readable message for a failed HTTP response. */
export async function httpError(res: Response, provider: string): Promise<Error> {
  let detail = '';
  try {
    const json = await res.json();
    detail = json.error?.message ?? json.error ?? json.message ?? '';
  } catch {
    // not JSON
  }
  const hint =
    res.status === 401 || res.status === 403 ? ' Verifique a API key (ou, no Ollama, a variável OLLAMA_ORIGINS).'
    : res.status === 429 ? ' Limite do plano gratuito atingido; tente mais tarde.'
    : '';
  return new Error(`${provider}: HTTP ${res.status}${detail ? ` — ${detail}` : ''}.${hint}`);
}
