import type { RewriteConfig, RewritePreset } from '../../shared/types.ts';
import { GeminiProvider } from './gemini.ts';
import { OpenAICompatibleProvider } from './openai-compatible.ts';
import type { RewriteProvider } from './types.ts';

interface PresetInfo {
  label: string;
  kind: 'openai' | 'gemini';
  url: string;
  model: string;
  needsKey: boolean;
  /** Where to get a free key / how to run it. */
  help: string;
}

export const GEMINI_DEFAULT_MODEL = 'gemini-3.5-flash-lite';
// Retired for new users (the API answers HTTP 404), so saved configs that still name it are migrated.
const GEMINI_RETIRED_MODEL = /(^|models\/)gemini-2\.5-flash(?=$|[:?/])/;

/** Free providers only. */
export const REWRITE_PRESETS: Record<RewritePreset, PresetInfo> = {
  ollama: {
    label: 'Ollama / LM Studio (local, sem API key)',
    kind: 'openai',
    url: 'http://localhost:11434/v1/chat/completions',
    model: 'llama3.2',
    needsKey: false,
    help: 'Rode o Ollama com OLLAMA_ORIGINS=chrome-extension://* (LM Studio: http://localhost:1234/v1/chat/completions com CORS ativo).',
  },
  groq: {
    label: 'Groq (Free Tier)',
    kind: 'openai',
    url: 'https://api.groq.com/openai/v1/chat/completions',
    model: 'llama-3.3-70b-versatile',
    needsKey: true,
    help: 'Crie uma chave gratuita em https://console.groq.com/keys',
  },
  'openrouter-free': {
    label: 'OpenRouter (somente modelos :free)',
    kind: 'openai',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    model: 'meta-llama/llama-3.3-70b-instruct:free',
    needsKey: true,
    help: 'Crie uma chave em https://openrouter.ai/keys e use um modelo terminado em ":free".',
  },
  'gemini-free': {
    label: 'Google Gemini API (Free Tier)',
    kind: 'gemini',
    url: 'https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent?alt=sse',
    model: GEMINI_DEFAULT_MODEL,
    needsKey: true,
    help: 'Crie uma chave gratuita em https://aistudio.google.com/apikey',
  },
};

/** Saved config with retired defaults replaced (gemini-2.5-flash -> gemini-3.5-flash-lite). */
export function migrateRewriteConfig(config: RewriteConfig): RewriteConfig {
  if (config.preset !== 'gemini-free') return config;
  const fix = (s: string) => s.replace(GEMINI_RETIRED_MODEL, `$1${GEMINI_DEFAULT_MODEL}`);
  return { ...config, model: fix(config.model.trim()), url: fix(config.url.trim()) };
}

/** Config with preset defaults applied and {model} expanded in the URL. */
export function resolveRewriteConfig(saved: RewriteConfig): RewriteConfig {
  const config = migrateRewriteConfig(saved);
  const preset = REWRITE_PRESETS[config.preset] ?? REWRITE_PRESETS.ollama;
  const model = config.model.trim() || preset.model;
  const url = (config.url.trim() || preset.url).replace('{model}', model);
  return { preset: config.preset in REWRITE_PRESETS ? config.preset : 'ollama', url, model, apiKey: config.apiKey.trim() };
}

/** Why the config cannot be used, in Portuguese for the UI; null when it is usable. */
export function rewriteConfigProblem(config: RewriteConfig): string | null {
  const resolved = resolveRewriteConfig(config);
  const preset = REWRITE_PRESETS[resolved.preset];
  let url: URL;
  try {
    url = new URL(resolved.url);
  } catch {
    return 'URL do provedor de reescrita inválida.';
  }
  if (!/^https?:$/.test(url.protocol)) return 'A URL do provedor deve começar com http:// ou https://.';
  if (preset.needsKey && !resolved.apiKey) return `Informe a API key do ${preset.label} nas Configurações.`;
  if (resolved.preset === 'openrouter-free' && !resolved.model.endsWith(':free')) {
    return 'No OpenRouter use apenas modelos gratuitos (o nome termina em ":free").';
  }
  return null;
}

/** Host permission pattern for the provider's origin (requested on demand, never in the manifest). */
export function originPattern(url: string): string {
  return `${new URL(url).origin}/*`;
}

export function createRewriteProvider(config: RewriteConfig): RewriteProvider {
  const resolved = resolveRewriteConfig(config);
  const preset = REWRITE_PRESETS[resolved.preset];
  return preset.kind === 'gemini'
    ? new GeminiProvider(resolved.url, resolved.apiKey)
    : new OpenAICompatibleProvider(preset.label, resolved.url, resolved.model, resolved.apiKey);
}
