import type { RewriteMode } from '../../shared/types.ts';

const MODE_INSTRUCTIONS: Record<RewriteMode, string> = {
  formal: 'Rewrite the text in a formal, professional register.',
  concise: 'Rewrite the text to be as short and direct as possible while keeping every key piece of information.',
  fluent: 'Rewrite the text so it reads naturally and fluently, fixing awkward phrasing, grammar and spelling.',
  simple: 'Rewrite the text with plain, everyday words and short sentences that anyone can understand.',
};

/** System + user messages for a rewrite. The model must keep the text's language and answer with the text only. */
export function buildRewritePrompt(text: string, mode: RewriteMode): { system: string; user: string } {
  const instruction = MODE_INSTRUCTIONS[mode];
  if (!instruction) throw new Error(`Unknown rewrite mode: ${mode}`);
  return {
    system:
      `You are a writing assistant. ${instruction} ` +
      'Keep the original language of the text (never translate it) and preserve its meaning, names and numbers. ' +
      'Reply with the rewritten text only: no introduction, explanations, quotes or markdown.',
    user: text,
  };
}
