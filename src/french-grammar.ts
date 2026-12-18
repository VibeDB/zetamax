import { formatFrenchNumber } from './french';

let cached: string | null = null;

/**
 * Inclusive top of the phrase list. Default multiplication answers reach 1,200,
 * and Vosk can chain these phrases for larger thousands.
 */
export const FRENCH_GRAMMAR_MAX = 2000;

/** Single tokens the small French model does not contain. Spaced forms still work. */
const ABSENT_TOKENS = new Set([
  'quatre-cents',
  'sept-cents',
  'huit-cents',
  'neuf-cents',
  'huitante',
]);

/**
 * Phrases for the French small model's runtime graph (Gr.fst + HCLr.fst).
 * Hyphenated forms of 0–99 are in that lexicon. Longer hyphenated compounds
 * often are not, so values above 99 are listed in spaced and written forms only.
 * `[unk]` keeps non-number speech from being forced onto a nearby number.
 */
export function frenchNumberPhrases(): string[] {
  const phrases = new Set<string>();
  const addForms = (phrase: string, hyphenated: boolean) => {
    if (!phrase || ABSENT_TOKENS.has(phrase)) return;
    phrases.add(phrase);
    phrases.add(phrase.replace(/-/g, ' '));
    if (!hyphenated) return;
    const joined = phrase.replace(/ /g, '-');
    if (!ABSENT_TOKENS.has(joined)) phrases.add(joined);
  };
  for (let value = 0; value <= FRENCH_GRAMMAR_MAX; value += 1) {
    addForms(formatFrenchNumber(value), value <= 99);
  }
  for (const word of ['zero', 'une', 'septante', 'octante', 'nonante', 'mil', 'cents', 'quatre-vingt', 'quatre vingt']) {
    addForms(word, true);
  }
  for (let value = 1; value <= 20; value += 1) {
    phrases.add(`moins ${formatFrenchNumber(value).replace(/-/g, ' ')}`);
  }
  phrases.add('moins cent');
  phrases.add('moins mille');
  phrases.add('[unk]');
  return [...phrases];
}

export function frenchNumberGrammar(): string {
  if (!cached) cached = JSON.stringify(frenchNumberPhrases());
  return cached;
}
