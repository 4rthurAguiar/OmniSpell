// Dependency-free so storage.ts (also bundled for content scripts) can migrate without pulling in the providers.
import type { RewriteConfig } from './types.ts';

export const GEMINI_DEFAULT_MODEL = 'gemini-3.5-flash-lite';
// Retired for new users (the API answers HTTP 404), so saved configs that still name it are migrated.
const GEMINI_RETIRED_MODEL = /(^|models\/)gemini-2\.5-flash(?=$|[:?/])/;

export const isRetiredGeminiModel = (model: string) => GEMINI_RETIRED_MODEL.test(model);

/** Saved config with retired defaults replaced (gemini-2.5-flash -> gemini-3.5-flash-lite). */
export function migrateRewriteConfig(config: RewriteConfig): RewriteConfig {
  if (config.preset !== 'gemini-free') return config;
  const fix = (s: string) => s.replace(GEMINI_RETIRED_MODEL, `$1${GEMINI_DEFAULT_MODEL}`);
  return { ...config, model: fix(config.model.trim()), url: fix(config.url.trim()) };
}
