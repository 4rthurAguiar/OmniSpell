import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { EMPTY_OUTPUT_MESSAGE, GeminiProvider, replacementModel } from '../src/providers/rewrite/gemini.ts';
import { OpenAICompatibleProvider } from '../src/providers/rewrite/openai-compatible.ts';
import { GEMINI_DEFAULT_MODEL, REWRITE_PRESETS, createRewriteProvider, migrateRewriteConfig, originPattern, resolveRewriteConfig, rewriteConfigProblem } from '../src/providers/rewrite/presets.ts';
import { buildRewritePrompt } from '../src/providers/rewrite/prompt.ts';
import { createEventParser, geminiDelta, openAIDelta, readEventStream } from '../src/providers/rewrite/stream.ts';
import type { RewriteMode } from '../src/shared/types.ts';

const enc = new TextEncoder();

/** A fetch body that emits the given byte chunks, optionally one per `delayMs`. */
function body(chunks: (string | Uint8Array)[], delayMs = 0): ReadableStream<Uint8Array> {
  let i = 0;
  return new ReadableStream({
    async pull(controller) {
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      if (i >= chunks.length) return controller.close();
      const c = chunks[i++];
      controller.enqueue(typeof c === 'string' ? enc.encode(c) : c);
    },
  });
}

async function collect(it: AsyncIterable<string>): Promise<string[]> {
  const out: string[] = [];
  for await (const x of it) out.push(x);
  return out;
}

const sse = (obj: unknown) => `data: ${JSON.stringify(obj)}\n\n`;
const openAIChunk = (content: string) => sse({ choices: [{ delta: { content } }] });

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

// ---------- SSE / NDJSON parsing ----------

test('event parser joins events split across arbitrary chunk boundaries', () => {
  const stream = `${openAIChunk('Olá')}: keep-alive\n\n${openAIChunk(' mundo')}data: [DONE]\n\n`;
  const p = createEventParser();
  const payloads: string[] = [];
  for (const ch of stream) payloads.push(...p.push(ch)); // worst case: one character per chunk
  payloads.push(...p.flush());
  assert.deepEqual(payloads.map((x) => (x === '[DONE]' ? x : openAIDelta(x))), ['Olá', ' mundo', '[DONE]']);
});

test('event parser handles CRLF split between chunks, multi-line data and a final event without blank line', () => {
  const p = createEventParser();
  const out = [...p.push('data: a\r'), ...p.push('\ndata: b\r\n\r\nevent: x\nid: 1\ndata: c')];
  assert.deepEqual(out, ['a\nb']);
  assert.deepEqual(p.flush(), ['c']);
});

test('event parser accepts NDJSON lines (Ollama native API)', () => {
  const p = createEventParser();
  const out = [...p.push('{"message":{"content":"Oi"},"done":false}\n{"message":{"content":"!"},'), ...p.push('"done":true}\n')];
  assert.deepEqual(out.map(openAIDelta), ['Oi', '!']);
});

test('readEventStream decodes UTF-8 characters split across byte chunks', async () => {
  const bytes = enc.encode(openAIChunk('ação é ótima'));
  const cut = bytes.indexOf(0xc3) + 1; // split inside the 2-byte "ç"
  const payloads = await collect(readEventStream(body([bytes.slice(0, cut), bytes.slice(cut)])));
  assert.equal(openAIDelta(payloads[0]), 'ação é ótima');
});

test('delta extractors: OpenAI-compatible, Gemini and provider errors', () => {
  assert.equal(openAIDelta('[DONE]'), null);
  assert.equal(openAIDelta('{"choices":[{"delta":{"role":"assistant"}}]}'), '');
  assert.throws(() => openAIDelta('{"error":{"message":"rate limited"}}'), /rate limited/);
  assert.equal(geminiDelta('{"candidates":[{"content":{"parts":[{"text":"Bom "},{"text":"dia"}]}}]}'), 'Bom dia');
  assert.equal(geminiDelta('{"candidates":[{"finishReason":"STOP"}]}'), '');
  assert.throws(() => geminiDelta('{"error":{"message":"API key not valid"}}'), /API key not valid/);
});

// ---------- prompts ----------

test('rewrite prompts: one distinct instruction per mode, always keeping the original language', () => {
  const modes: RewriteMode[] = ['formal', 'concise', 'fluent', 'simple'];
  const systems = modes.map((m) => buildRewritePrompt('Texto de teste.', m));
  assert.equal(new Set(systems.map((s) => s.system)).size, 4);
  for (const p of systems) {
    assert.equal(p.user, 'Texto de teste.');
    assert.match(p.system, /original language/);
    assert.match(p.system, /never translate/);
  }
  assert.match(systems[0].system, /formal/);
  assert.match(systems[1].system, /short/);
  assert.throws(() => buildRewritePrompt('x', 'pirate' as RewriteMode), /Unknown rewrite mode/);
});

// ---------- providers (fetch mocked) ----------

test('OpenAI-compatible provider streams deltas and sends model, stream and bearer key', async () => {
  let request: { url: string; init: RequestInit } | null = null;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    request = { url, init };
    return new Response(body([openAIChunk('Prezado'), openAIChunk(' senhor'), 'data: [DONE]\n\n', openAIChunk('ignored')]), { status: 200 });
  }) as typeof fetch;
  const provider = new OpenAICompatibleProvider('Groq', 'https://api.groq.com/openai/v1/chat/completions', 'llama-3.3-70b-versatile', 'gsk_test');
  const out = await collect(provider.rewrite('oi', 'formal', new AbortController().signal));
  assert.equal(out.join(''), 'Prezado senhor');
  const sent = JSON.parse(String(request!.init.body));
  assert.equal(sent.model, 'llama-3.3-70b-versatile');
  assert.equal(sent.stream, true);
  assert.equal(sent.messages[1].content, 'oi');
  assert.equal((request!.init.headers as Record<string, string>).Authorization, 'Bearer gsk_test');
});

test('Gemini provider uses the model URL, the x-goog-api-key header and SSE parts', async () => {
  let request: { url: string; init: RequestInit } | null = null;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    request = { url, init };
    return new Response(body([sse({ candidates: [{ content: { parts: [{ text: 'Olá, ' }] } }] }), sse({ candidates: [{ content: { parts: [{ text: 'tudo bem?' }] } }] })]));
  }) as typeof fetch;
  const provider = createRewriteProvider({ preset: 'gemini-free', url: '', model: '', apiKey: 'AIza-test' });
  assert.ok(provider instanceof GeminiProvider);
  const out = await collect(provider.rewrite('oi tudo bem', 'fluent', new AbortController().signal));
  assert.equal(out.join(''), 'Olá, tudo bem?');
  assert.equal(request!.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse');
  assert.equal((request!.init.headers as Record<string, string>)['x-goog-api-key'], 'AIza-test');
  assert.ok(!request!.url.includes('AIza-test'), 'the key must not go in the URL');
});

test('aborting stops a slow stream mid-way and rejects with AbortError', async () => {
  const chunks = Array.from({ length: 50 }, (_, i) => openAIChunk(`w${i} `));
  let cancelled = false;
  globalThis.fetch = (async () => {
    const b = body(chunks, 5);
    const reader = b.getReader();
    // Track the body's cancellation, which is what the service worker relies on.
    const tracked = new ReadableStream<Uint8Array>({
      pull: async (c) => {
        const { done, value } = await reader.read();
        if (done) c.close();
        else c.enqueue(value);
      },
      cancel: () => {
        cancelled = true;
        return reader.cancel();
      },
    });
    return new Response(tracked);
  }) as typeof fetch;
  const controller = new AbortController();
  const received: string[] = [];
  const provider = new OpenAICompatibleProvider('Ollama', 'http://localhost:11434/v1/chat/completions', 'llama3.2');
  await assert.rejects(async () => {
    for await (const d of provider.rewrite('texto', 'simple', controller.signal)) {
      received.push(d);
      if (received.length === 3) controller.abort();
    }
  }, (e: Error) => e.name === 'AbortError');
  assert.equal(received.length, 3);
  assert.ok(cancelled, 'the response body was cancelled');
});

test('HTTP errors become readable messages', async () => {
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: { message: 'Invalid API Key' } }), { status: 401 })) as typeof fetch;
  const provider = createRewriteProvider({ preset: 'groq', url: '', model: '', apiKey: 'bad' });
  await assert.rejects(collect(provider.rewrite('x', 'formal', new AbortController().signal)), /HTTP 401 — Invalid API Key.*API key/);
});

// ---------- presets ----------

test('presets: defaults, required keys, free-only OpenRouter models and origin permission pattern', () => {
  const ollama = resolveRewriteConfig({ preset: 'ollama', url: '', model: '', apiKey: '' });
  assert.equal(ollama.url, 'http://localhost:11434/v1/chat/completions');
  assert.equal(ollama.model, 'llama3.2');
  assert.equal(rewriteConfigProblem(ollama), null); // no key needed locally
  assert.match(rewriteConfigProblem({ preset: 'groq', url: '', model: '', apiKey: '' })!, /API key/);
  assert.match(rewriteConfigProblem({ preset: 'openrouter-free', url: '', model: 'openai/gpt-4o', apiKey: 'k' })!, /:free/);
  assert.equal(rewriteConfigProblem({ preset: 'openrouter-free', url: '', model: '', apiKey: 'k' }), null);
  assert.match(rewriteConfigProblem({ preset: 'ollama', url: 'ftp://x', model: '', apiKey: '' })!, /http/);
  assert.equal(originPattern(resolveRewriteConfig({ preset: 'gemini-free', url: '', model: '', apiKey: 'k' }).url), 'https://generativelanguage.googleapis.com/*');
});

test('Gemini default model is gemini-3.5-flash-lite', () => {
  assert.equal(GEMINI_DEFAULT_MODEL, 'gemini-3.5-flash-lite');
  assert.equal(REWRITE_PRESETS['gemini-free'].model, 'gemini-3.5-flash-lite');
  const resolved = resolveRewriteConfig({ preset: 'gemini-free', url: '', model: '', apiKey: 'k' });
  assert.equal(resolved.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse');
});

test('saved configs with the retired gemini-2.5-flash are migrated automatically', () => {
  const base = { preset: 'gemini-free' as const, apiKey: 'k' };
  const byModel = resolveRewriteConfig({ ...base, url: '', model: 'gemini-2.5-flash' });
  assert.equal(byModel.model, 'gemini-3.5-flash-lite');
  assert.ok(byModel.url.includes('models/gemini-3.5-flash-lite:streamGenerateContent'));
  const oldUrl = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse';
  const byUrl = migrateRewriteConfig({ ...base, url: oldUrl, model: '' });
  assert.equal(byUrl.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse');
  // Other models and other presets are left alone.
  assert.equal(migrateRewriteConfig({ ...base, url: '', model: 'gemini-2.5-flash-lite' }).model, 'gemini-2.5-flash-lite');
  assert.equal(migrateRewriteConfig({ ...base, url: '', model: 'gemini-2.5-pro' }).model, 'gemini-2.5-pro');
  const groq = { preset: 'groq' as const, url: '', model: 'gemini-2.5-flash', apiKey: 'k' };
  assert.equal(migrateRewriteConfig(groq), groq);
});

// ---------- Gemini: retired models, 404 fallback, empty output ----------

const GEMINI_URL = (model: string) => `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`;
const RETIRED_404 = {
  error: {
    code: 404,
    message: 'This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.5-flash-lite.',
    status: 'NOT_FOUND',
  },
};

test('replacementModel picks the model the 404 recommends, else the default for a retired model', () => {
  assert.equal(replacementModel('gemini-2.5-flash', RETIRED_404.error.message), 'gemini-3.5-flash-lite');
  assert.equal(replacementModel('gemini-2.5-flash', 'not found'), 'gemini-3.5-flash-lite');
  assert.equal(replacementModel('gemini-9-custom', 'models/gemini-9-custom is not found'), null);
  assert.equal(replacementModel('gemini-3.5-flash-lite', 'not found'), null);
});

test('Gemini retries once with the recommended model after HTTP 404', async () => {
  const urls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    urls.push(url);
    if (url.includes('gemini-2.5-flash')) return new Response(JSON.stringify(RETIRED_404), { status: 404 });
    return new Response(body([sse({ candidates: [{ content: { parts: [{ text: 'Tudo certo.' }] } }] })]));
  }) as typeof fetch;
  const out = await collect(new GeminiProvider(GEMINI_URL('gemini-2.5-flash'), 'k').rewrite('tudo certo', 'formal', new AbortController().signal));
  assert.equal(out.join(''), 'Tudo certo.');
  assert.deepEqual(urls, [GEMINI_URL('gemini-2.5-flash'), GEMINI_URL('gemini-3.5-flash-lite')]);
});

test('Gemini 404 without a better model is reported once, with the API message', async () => {
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return new Response(JSON.stringify({ error: { message: 'models/gemini-x-custom is not found' } }), { status: 404 });
  }) as typeof fetch;
  await assert.rejects(collect(new GeminiProvider(GEMINI_URL('gemini-x-custom'), 'k').rewrite('oi', 'formal', new AbortController().signal)), /Gemini: HTTP 404 — models\/gemini-x-custom is not found/);
  assert.equal(calls, 1);
});

test('an empty Gemini stream (e.g. safety block) becomes a friendly error', async () => {
  globalThis.fetch = (async () => new Response(body([sse({ candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] })]))) as typeof fetch;
  await assert.rejects(
    collect(new GeminiProvider(GEMINI_URL('gemini-3.5-flash-lite'), 'k').rewrite('texto', 'formal', new AbortController().signal)),
    { message: 'O provedor não retornou texto (possível filtro de conteúdo: SAFETY).' },
  );
  globalThis.fetch = (async () => new Response(body([]))) as typeof fetch;
  await assert.rejects(collect(new GeminiProvider(GEMINI_URL('gemini-3.5-flash-lite'), 'k').rewrite('texto', 'formal', new AbortController().signal)), {
    message: EMPTY_OUTPUT_MESSAGE,
  });
});

test('getRewriteConfig migrates gemini-2.5-flash and persists it in chrome.storage.local', async () => {
  const store: Record<string, unknown> = {
    rewriteConfig: { preset: 'gemini-free', url: GEMINI_URL('gemini-2.5-flash'), model: 'gemini-2.5-flash', apiKey: 'k' },
  };
  const writes: unknown[] = [];
  (globalThis as { chrome?: unknown }).chrome = {
    storage: {
      local: {
        get: async (key: string) => ({ [key]: store[key] }),
        set: async (items: Record<string, unknown>) => {
          writes.push(items);
          Object.assign(store, items);
        },
      },
    },
  };
  try {
    const { getRewriteConfig } = await import('../src/shared/storage.ts');
    const config = await getRewriteConfig();
    assert.equal(config.model, 'gemini-3.5-flash-lite');
    assert.equal(config.url, GEMINI_URL('gemini-3.5-flash-lite'));
    assert.deepEqual(store.rewriteConfig, config);
    assert.equal(writes.length, 1);
    await getRewriteConfig(); // already migrated: no more writes
    assert.equal(writes.length, 1);
  } finally {
    delete (globalThis as { chrome?: unknown }).chrome;
  }
});
