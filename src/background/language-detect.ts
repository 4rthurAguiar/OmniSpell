// On-device language detection for the service worker: a compact profile per language (distinctive
// function words + spelling patterns), so no network call and no large n-gram tables (~3 KB).
// Only the languages OmniSpell maps to LanguageTool codes are considered.
import { maskProtected } from '../shared/prefilter.ts';

/** ISO 639-3 -> LanguageTool language code. */
export const ISO_TO_LANGUAGETOOL: Record<string, string> = {
  por: 'pt-BR',
  eng: 'en-US',
  spa: 'es',
  fra: 'fr',
  deu: 'de-DE',
  ita: 'it',
  nld: 'nl',
};

/** Below this many characters (ignoring URLs, code...) detection is skipped and LanguageTool gets "auto". */
export const MIN_DETECT_LENGTH = 20;
const MIN_SCORE = 2.5;
/** The winner must beat the runner-up by this factor, otherwise the text is ambiguous. */
const MIN_RATIO = 1.5;

interface Profile {
  /** Words that are common in this language and rare in the others considered. */
  words: Set<string>;
  /** Letter sequences typical of the language's spelling. */
  patterns: RegExp;
}

const profile = (words: string, patterns: RegExp): Profile => ({ words: new Set(words.split(' ')), patterns });

const PROFILES: Record<string, Profile> = {
  por: profile(
    'não você vocês nós eu ele ela eles elas um uma uns umas os as do da dos das na nas ao aos pelo pela pelos pelas é são estão foi ser ter tem têm isso isto esse essa muito muita também já mais mas então quando onde até sem com seu sua meu minha gente agora aqui hoje amanhã obrigado obrigada em vou vai fazer ainda depois coisa ontem fui foram estava tinha pra pro num numa dele dela nosso nossa',
    /ção|ções|ã|õ|lh|nh|ê/g,
  ),
  spa: profile(
    'el los las del al y es son están fue tiene muy también ya más pero cuando donde hasta sin con su sus mi yo él ella ellos ellas nosotros usted ustedes hay esto eso hoy mañana gracias hola pues bien todo nada algo',
    /ñ|ción|ciones|¿|¡/g,
  ),
  eng: profile(
    'the and are was were be been have has had with you your this that these those not for from of to it they we she will would can could should my our their what which who when there here very also just because about an',
    /th|wh|ght|\bi\b/g,
  ),
  fra: profile(
    'le les des du une et est sont été être avoir je tu il elle nous vous ils elles ce cette ces pas ne qui dans pour avec sur au aux mais ou où très aussi déjà demain merci bonjour sans',
    /eau|aux\b|[èêëîûœ]|\b[ldjnmcs]'|qu'/g,
  ),
  deu: profile(
    'der die das und ist sind war nicht ich du er wir ihr ein eine einen dem den des mit für auf von zu auch noch schon sehr aber oder wenn dass morgen heute danke sie es',
    /[äöüß]|sch|ung\b|ich\b/g,
  ),
  ita: profile(
    'il lo gli della delle degli dei nel nella è sono stato essere avere ho hai ha non che per anche già più ma perché quando dove questo questa molto domani oggi grazie ciao sei siamo',
    /zione|zioni|gli|cch|[ìò]/g,
  ),
  nld: profile(
    'het een zijn niet ik jij hij zij wij jullie van op met voor ook nog al maar als dat wat er naar morgen vandaag bedankt dank ze deze dit',
    /ij|aa|oe|uu/g,
  ),
};

/** Per-language scores (higher = more likely). Exported for tests. */
export function languageScores(text: string): Record<string, number> {
  const lower = text.toLowerCase();
  const tokens = lower.match(/\p{L}+(?:'\p{L}+)?/gu) ?? [];
  const scores: Record<string, number> = {};
  for (const [lang, p] of Object.entries(PROFILES)) {
    let score = 0;
    for (const t of tokens) if (p.words.has(t)) score += 2;
    score += (lower.match(p.patterns)?.length ?? 0) * 0.5;
    scores[lang] = score;
  }
  return scores;
}

/**
 * LanguageTool code of the text's language, or null when the text is too short (< 20 chars once URLs,
 * e-mails and code are removed), ambiguous or not confidently one of the supported languages.
 */
export function detectLanguage(text: string): string | null {
  const sample = maskProtected(text).replace(/\s+/g, ' ').trim();
  if (sample.length < MIN_DETECT_LENGTH) return null;
  const [best, second] = Object.entries(languageScores(sample)).sort((a, b) => b[1] - a[1]);
  if (best[1] < MIN_SCORE || best[1] < second[1] * MIN_RATIO) return null;
  return ISO_TO_LANGUAGETOOL[best[0]];
}
