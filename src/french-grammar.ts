import { formatFrenchNumber } from './french';

let cached: string | null = null;

/** Single tokens the small French model does not contain. Spaced forms still work. */
const ABSENT_TOKENS = new Set(['quatre-cents', 'sept-cents', 'huit-cents', 'neuf-cents']);

/**
 * Phrases for the French small model's runtime graph (Gr.fst + HCLr.fst).
 * Hyphenated forms of 0–99 are in that lexicon. A few hundred-compounds are not,
 * and those tokens are omitted so Vosk does not warn about them.
 */
export function frenchNumberPhrases(): string[] {
  const phrases = new Set<string>();
  const addForms = (phrase: string) => {
    phrases.add(phrase);
    phrases.add(phrase.replace(/-/g, ' '));
    const hyphenated = phrase.replace(/ /g, '-');
    if (!ABSENT_TOKENS.has(hyphenated)) phrases.add(hyphenated);
  };
  for (let value = 0; value <= 99; value += 1) addForms(formatFrenchNumber(value));
  for (const value of [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]) addForms(formatFrenchNumber(value));
  for (const word of ['zero', 'une', 'septante', 'octante', 'nonante', 'mil', 'cents', 'quatre-vingt', 'quatre vingt']) {
    addForms(word);
  }
  for (let value = 1; value <= 20; value += 1) {
    phrases.add(`moins ${formatFrenchNumber(value).replace(/-/g, ' ')}`);
  }
  phrases.add('moins cent');
  phrases.add('moins mille');
  return [...phrases];
}

export function frenchNumberGrammar(): string {
  if (!cached) cached = JSON.stringify(frenchNumberPhrases());
  return cached;
}
