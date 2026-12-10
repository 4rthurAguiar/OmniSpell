import type { Category, Language, Match } from '../shared/types';
import type { GrammarProvider } from './types';

interface LTMatch {
  message: string;
  shortMessage?: string;
  offset: number;
  length: number;
  replacements: { value: string }[];
  rule: { id: string; issueType?: string; category?: { id?: string } };
}

const STYLE_ISSUES = new Set(['style', 'register', 'locale-violation']);

function toCategory(rule: LTMatch['rule']): Category {
  if (rule.issueType === 'misspelling' || rule.category?.id === 'TYPOS') return 'spelling';
  return STYLE_ISSUES.has(rule.issueType ?? '') || rule.category?.id === 'STYLE' ? 'style' : 'grammar';
}

/** LanguageTool HTTP API (public api.languagetool.org or a self-hosted server). */
export class LanguageToolProvider implements GrammarProvider {
  readonly name = 'LanguageTool';
  private readonly url: string;

  constructor(url: string) {
    this.url = url;
  }

  async check(text: string, language: Language, signal: AbortSignal): Promise<Match[]> {
    const body = new URLSearchParams({ text, language });
    // With auto-detection LanguageTool needs a variant to enable spell checking for these languages.
    if (language === 'auto') body.set('preferredVariants', 'pt-BR,en-US');
    const res = await fetch(this.url, { method: 'POST', body, signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(res.status === 429 ? 'Limite de requisições da API atingido' : `LanguageTool HTTP ${res.status}`);
    const data = (await res.json()) as { matches: LTMatch[] };
    return data.matches.map((m) => ({
      id: `${m.rule.id}:${m.offset}`,
      offset: m.offset,
      length: m.length,
      message: m.message,
      shortMessage: m.shortMessage ?? '',
      replacements: m.replacements.slice(0, 6).map((r) => r.value),
      category: toCategory(m.rule),
      ruleId: m.rule.id,
    }));
  }
}
