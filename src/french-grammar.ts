import { formatFrenchNumber } from './french';

let cached: string | null = null;

/** Single tokens the small French model does not contain. Spaced forms still work. */
const ABSENT_TOKENS = new Set([
  'quatre-cents',
  'sept-cents',
  'huit-cents',
  'neuf-cents',
  'huitante',
]);

/**
 * Compact phrases for vosk-model-small-fr-0.22.
 * Runtime grammar is a bigram graph, so 0–99, 100–199, hundred stems, and
 * thousand stems can chain into the rest of 100–2000. Enumerating every
 * compound made a 3,000-phrase graph that hurt short answers. Hyphenated
 * tokens are listed only through 99, where the small lexicon contains them.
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
  for (let value = 0; value <= 99; value += 1) addForms(formatFrenchNumber(value), true);
  for (let value = 100; value <= 199; value += 1) addForms(formatFrenchNumber(value), false);
  for (let hundreds = 2; hundreds <= 9; hundreds += 1) {
    addForms(`${formatFrenchNumber(hundreds)} cent`, false);
    addForms(formatFrenchNumber(hundreds * 100), false);
  }
  addForms('mille', true);
  addForms('mil', true);
  for (let value = 1001; value <= 1020; value += 1) addForms(formatFrenchNumber(value), false);
  for (let thousands = 2; thousands <= 9; thousands += 1) {
    addForms(`${formatFrenchNumber(thousands)} mille`, false);
  }
  for (const word of ['zero', 'une', 'septante', 'octante', 'nonante', 'mil', 'cents', 'quatre-vingt', 'quatre vingt']) {
    addForms(word, true);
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
