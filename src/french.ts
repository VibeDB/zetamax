/**
 * French spoken numbers for local voice answers.
 *
 * Homophones of "cent" and "vingt" are accepted only when the utterance also
 * contains a real number word, so a lone "sans" or "vin" cannot advance a drill.
 * Fillers are ignored. Anything else that is not a number rejects the whole phrase.
 */

const FILLERS = new Set(['euh', 'heu', 'hum', 'hmm', 'ah', 'oh', 'alors', 'donc', 'bon', 'ben', 'voila', 'voilà']);

const CENT_HOMOPHONES: Record<string, string> = {
  sans: 'cent',
  sang: 'cent',
  sens: 'cent',
  sent: 'cent',
};

const VINGT_HOMOPHONES: Record<string, string> = {
  vin: 'vingt',
  vins: 'vingt',
  vint: 'vingt',
  vain: 'vingt',
};

const CORE_WORDS = new Set([
  'zéro',
  'zero',
  'un',
  'une',
  'deux',
  'trois',
  'quatre',
  'cinq',
  'six',
  'sept',
  'huit',
  'neuf',
  'dix',
  'onze',
  'douze',
  'treize',
  'quatorze',
  'quinze',
  'seize',
  'vingt',
  'vingts',
  'trente',
  'quarante',
  'cinquante',
  'soixante',
  'septante',
  'huitante',
  'octante',
  'nonante',
  'cent',
  'cents',
  'mille',
  'mil',
  'moins',
]);

const SIMPLE_UNITS: Record<string, number> = {
  un: 1,
  une: 1,
  deux: 2,
  trois: 3,
  quatre: 4,
  cinq: 5,
  six: 6,
  sept: 7,
  huit: 8,
  neuf: 9,
  '1': 1,
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
};

const TEENS: Record<string, number> = {
  onze: 11,
  douze: 12,
  treize: 13,
  quatorze: 14,
  quinze: 15,
  seize: 16,
};

const TENS: Record<string, number> = {
  vingt: 20,
  trente: 30,
  quarante: 40,
  cinquante: 50,
  septante: 70,
  huitante: 80,
  octante: 80,
  nonante: 90,
};

const UNIT_WORDS = ['', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf'];
const TEEN_WORDS = [
  'dix',
  'onze',
  'douze',
  'treize',
  'quatorze',
  'quinze',
  'seize',
  'dix-sept',
  'dix-huit',
  'dix-neuf',
];

interface Span {
  value: number;
  next: number;
}

/** Repeat window: a just-finished utterance must not answer the next question. */
export const SPEECH_REPEAT_MS = 400;

export interface SpeechCursor {
  /** Words already used as an answer inside the current utterance. */
  taken: string;
  /** Exact hypothesis ignored until this timestamp, after an utterance closes. */
  suppressText: string;
  suppressUntil: number;
}

export interface SpeechStep {
  cursor: SpeechCursor;
  matched: boolean;
  /** Normalized text the recognizer has produced for this utterance. */
  heard: string;
  /** Number this result names, or null when it should not be typed. */
  value: number | null;
}

export function emptySpeechCursor(): SpeechCursor {
  return { taken: '', suppressText: '', suppressUntil: 0 };
}

export function canonicalTranscript(raw: string): string {
  return tokenize(raw).join(' ');
}

/**
 * Words that can still be the start of a longer number in the same breath.
 * A teen such as "quinze" is not in this set. A bare unit is handled below,
 * because "trois" can become "trois cent" while "quarante deux" is finished.
 */
const GROWABLE_LAST = new Set([
  'quatre',
  'dix',
  'vingt',
  'trente',
  'quarante',
  'cinquante',
  'soixante',
  'septante',
  'huitante',
  'octante',
  'nonante',
  'cent',
  'cents',
  'mille',
  'mil',
]);

/**
 * True when another word could still change this number, as in "cent"
 * before "cent onze", or "quarante" before "quarante deux".
 */
export function frenchNumberCanGrow(raw: string): boolean {
  const tokens = numberTokens(raw);
  if (tokens[0] === 'moins') tokens.shift();
  const last = tokens[tokens.length - 1];
  if (!last || parseFrenchNumber(tokens.join(' ')) === null) return false;
  if (GROWABLE_LAST.has(last)) return true;
  if (SIMPLE_UNITS[last] === undefined) return false;
  const before = tokens[tokens.length - 2];
  return tokens.length === 1 || before === 'mille' || before === 'mil';
}

export function parseFrenchNumber(raw: string): number | null {
  const tokens = numberTokens(markInvalidDecimals(raw));
  if (tokens.length === 0) return null;
  let index = 0;
  let negative = false;
  if (tokens[0] === 'moins') {
    negative = true;
    index = 1;
    if (index >= tokens.length) return null;
  }
  const rest = tokens.slice(index);
  if (rest.every((token) => /^\d+$/.test(token))) {
    const digits = rest.join('');
    if (digits.length > 15) return null;
    const value = Number(digits);
    if (!Number.isSafeInteger(value)) return null;
    return applySign(value, negative);
  }
  const parsed = parseThousands(tokens, index);
  if (!parsed || parsed.next !== tokens.length) return null;
  return applySign(parsed.value, negative);
}

function applySign(value: number, negative: boolean): number {
  if (!negative || value === 0) return value;
  return -value;
}

export function formatFrenchNumber(value: number): string {
  if (!Number.isInteger(value)) throw new Error('formatFrenchNumber expects an integer');
  if (value < 0) return `moins ${formatFrenchNumber(-value)}`;
  if (value === 0) return 'zéro';
  return formatThousands(value, true);
}

export function stepSpeech(
  cursor: SpeechCursor,
  raw: string,
  target: number,
  phase: 'partial' | 'final',
  now: number,
): SpeechStep {
  if (isBlank(raw)) return { cursor: emptySpeechCursor(), matched: false, heard: '', value: null };
  const heard = canonicalTranscript(raw);

  if (
    !cursor.taken &&
    cursor.suppressText &&
    heard === cursor.suppressText &&
    now < cursor.suppressUntil
  ) {
    return { cursor, matched: false, heard, value: null };
  }

  if (cursor.taken && (heard === cursor.taken || heard.startsWith(`${cursor.taken} `))) {
    const suffix = heard.slice(cursor.taken.length).trim();
    const whole = suffix.length > 0 ? parseFrenchNumber(heard) : null;
    // A new number can start with the previous answer, as in "trois" then
    // "trois cent quatre-vingt-dix-neuf". Prefer that full parse. Slice only
    // when the leftover words make the whole transcript unreadable, as in
    // "quarante deux sept" after "quarante deux".
    const value = whole ?? (suffix.length > 0 ? parseFrenchNumber(suffix) : null);
    const matched = value === target;
    if (phase === 'final') return finish(heard, matched, now, value);
    if (matched) return { cursor: { taken: heard, suppressText: '', suppressUntil: 0 }, matched: true, heard, value };
    return { cursor, matched: false, heard, value };
  }

  if (cursor.taken) {
    // A later question can start a new phrase while the previous partial is
    // still marked taken, especially when Vosk never emits a final result.
    const next = parseFrenchNumber(heard);
    const nextMatched = next === target;
    if (phase === 'final') return finish(heard, nextMatched, now, next);
    if (nextMatched) return { cursor: { taken: heard, suppressText: '', suppressUntil: 0 }, matched: true, heard, value: next };
    return { cursor: next === null ? cursor : emptySpeechCursor(), matched: false, heard, value: next };
  }

  const value = parseFrenchNumber(heard);
  const matched = value === target;
  if (phase === 'final') return finish(heard, matched, now, value);
  if (matched) return { cursor: { taken: heard, suppressText: '', suppressUntil: 0 }, matched: true, heard, value };
  return { cursor: emptySpeechCursor(), matched: false, heard, value };
}

/** The keyboard answered, so the current hypothesis must not answer the next question. */
export function sealSpeech(cursor: SpeechCursor, raw: string, now: number): SpeechCursor {
  const heard = canonicalTranscript(raw);
  if (!heard) return cursor;
  return { taken: heard, suppressText: heard, suppressUntil: now + SPEECH_REPEAT_MS };
}

function finish(heard: string, matched: boolean, now: number, value: number | null): SpeechStep {
  return {
    cursor: { taken: '', suppressText: heard, suppressUntil: now + SPEECH_REPEAT_MS },
    matched,
    heard,
    value,
  };
}

function isBlank(raw: string): boolean {
  return !/[0-9a-zà-ÿ]/i.test(raw);
}

function numberTokens(raw: string): string[] {
  return rewriteHomophones(stripLeadIn(tokenize(raw).filter((token) => !FILLERS.has(token))));
}

/**
 * Cloud transcripts wrap the number: "C'est 399." The lead-in is not part of
 * the number, and any other extra word still rejects the phrase.
 */
function stripLeadIn(tokens: string[]): string[] {
  if (tokens[0] === 'c' && tokens[1] === 'est') return tokens.slice(2);
  return tokens;
}

/**
 * A dot or comma between digits is a thousands separator only when every group
 * after the first has three digits. `1.5` and `1,5` are decimals, not 15.
 */
function markInvalidDecimals(raw: string): string {
  return raw.replace(/\d+(?:[.,]\d+)+/g, (span) =>
    /^\d{1,3}(?:[.,]\d{3})+$/.test(span) ? span : span.replace(/[.,]/g, '_'),
  );
}

function tokenize(raw: string): string[] {
  return markInvalidDecimals(raw)
    .toLowerCase()
    .normalize('NFC')
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/['’]/g, ' ')
    .replace(/[=.,;:!?()«»"“”]/g, ' ')
    .replace(/(^|\s)[-\u2212\u2013](?=\d)/g, '$1moins ')
    .replace(/[\u2212\u2013]/g, ' ')
    .replace(/-/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function rewriteHomophones(tokens: string[]): string[] {
  const anchored = tokens.some((token) => CORE_WORDS.has(token) || /^\d+$/.test(token));
  if (!anchored) return tokens;
  return tokens.map((token) => CENT_HOMOPHONES[token] ?? VINGT_HOMOPHONES[token] ?? token);
}

function parseThousands(tokens: string[], index: number): Span | null {
  const token = tokens[index];
  if (token && /^\d+$/.test(token) && Number(token) > 999) {
    return { value: Number(token), next: index + 1 };
  }
  if (token === 'mille' || token === 'mil') {
    return withMille(1, index + 1, tokens);
  }
  const head = parseBelow1000(tokens, index);
  if (!head) return null;
  if (head.value >= 1 && head.value <= 999 && isMille(tokens[head.next])) {
    return withMille(head.value, head.next + 1, tokens);
  }
  return head;
}

function withMille(thousands: number, index: number, tokens: string[]): Span {
  if (tokens[index] === 'et' && (tokens[index + 1] === 'un' || tokens[index + 1] === 'une')) {
    return { value: thousands * 1000 + 1, next: index + 2 };
  }
  const tail = parseBelow1000(tokens, index);
  if (tail && tail.next > index) return { value: thousands * 1000 + tail.value, next: tail.next };
  return { value: thousands * 1000, next: index };
}

function parseBelow1000(tokens: string[], index: number): Span | null {
  const token = tokens[index];
  if (token && /^\d+$/.test(token)) {
    const value = Number(token);
    if (value <= 999) return { value, next: index + 1 };
    return null;
  }
  const unit = SIMPLE_UNITS[token ?? ''];
  if (unit && isCent(tokens[index + 1])) {
    return afterCent(unit * 100, index + 2, tokens);
  }
  if (isCent(token)) return afterCent(100, index + 1, tokens);
  return parseBelow100(tokens, index);
}

function afterCent(hundreds: number, index: number, tokens: string[]): Span {
  if (tokens[index] === 'et' && (tokens[index + 1] === 'un' || tokens[index + 1] === 'une')) {
    return { value: hundreds + 1, next: index + 2 };
  }
  const rest = parseBelow100(tokens, index);
  if (rest && rest.next > index) return { value: hundreds + rest.value, next: rest.next };
  return { value: hundreds, next: index };
}

function parseBelow100(tokens: string[], index: number): Span | null {
  const token = tokens[index];
  if (!token) return null;
  if (token === 'zéro' || token === 'zero' || token === '0') return { value: 0, next: index + 1 };
  if (token === 'quatre' && isVingt(tokens[index + 1])) return parseQuatreVingt(tokens, index);
  if (token === 'soixante') return parseSoixante(tokens, index);
  if (token === 'dix') return parseDix(tokens, index);
  const teen = TEENS[token];
  if (teen) return { value: teen, next: index + 1 };
  const ten = TENS[token];
  if (ten) return parseTen(ten, tokens, index + 1);
  const unit = SIMPLE_UNITS[token];
  if (unit) return { value: unit, next: index + 1 };
  return null;
}

function parseQuatreVingt(tokens: string[], index: number): Span | null {
  const plural = tokens[index + 1] === 'vingts';
  let cursor = index + 2;
  if (plural) return { value: 80, next: cursor };
  if (tokens[cursor] === 'dix') {
    cursor += 1;
    const unit = SIMPLE_UNITS[tokens[cursor] ?? ''];
    if (unit) return { value: 90 + unit, next: cursor + 1 };
    return { value: 90, next: cursor };
  }
  if (tokens[cursor] === 'et') {
    if (tokens[cursor + 1] === 'un' || tokens[cursor + 1] === 'une') return { value: 81, next: cursor + 2 };
    return null;
  }
  const teen = TEENS[tokens[cursor] ?? ''];
  if (teen) return { value: 80 + teen, next: cursor + 1 };
  const unit = SIMPLE_UNITS[tokens[cursor] ?? ''];
  if (unit) return { value: 80 + unit, next: cursor + 1 };
  return { value: 80, next: cursor };
}

function parseSoixante(tokens: string[], index: number): Span | null {
  let cursor = index + 1;
  if (tokens[cursor] === 'dix') {
    cursor += 1;
    const unit = SIMPLE_UNITS[tokens[cursor] ?? ''];
    if (unit) return { value: 70 + unit, next: cursor + 1 };
    return { value: 70, next: cursor };
  }
  if (tokens[cursor] === 'et') {
    if (tokens[cursor + 1] === 'un' || tokens[cursor + 1] === 'une') return { value: 61, next: cursor + 2 };
    if (tokens[cursor + 1] === 'onze') return { value: 71, next: cursor + 2 };
    return null;
  }
  const teen = TEENS[tokens[cursor] ?? ''];
  if (teen) return { value: 60 + teen, next: cursor + 1 };
  const unit = SIMPLE_UNITS[tokens[cursor] ?? ''];
  if (unit) return { value: 60 + unit, next: cursor + 1 };
  return { value: 60, next: cursor };
}

function parseDix(tokens: string[], index: number): Span {
  const unit = SIMPLE_UNITS[tokens[index + 1] ?? ''];
  if (unit === 7 || unit === 8 || unit === 9) return { value: 10 + unit, next: index + 2 };
  return { value: 10, next: index + 1 };
}

function parseTen(ten: number, tokens: string[], index: number): Span | null {
  if (tokens[index] === 'et') {
    if (tokens[index + 1] === 'un' || tokens[index + 1] === 'une') return { value: ten + 1, next: index + 2 };
    return null;
  }
  const unit = SIMPLE_UNITS[tokens[index] ?? ''];
  if (unit && unit >= 2) return { value: ten + unit, next: index + 1 };
  return { value: ten, next: index };
}

function isCent(token: string | undefined): boolean {
  return token === 'cent' || token === 'cents';
}

function isMille(token: string | undefined): boolean {
  return token === 'mille' || token === 'mil';
}

function isVingt(token: string | undefined): boolean {
  return token === 'vingt' || token === 'vingts';
}

function formatThousands(value: number, final: boolean): string {
  if (value < 1000) return formatBelow1000(value, final);
  const thousands = Math.floor(value / 1000);
  const rest = value % 1000;
  const head = thousands === 1 ? 'mille' : `${formatBelow1000(thousands, false)} mille`;
  if (rest === 0) return head;
  return `${head} ${formatBelow1000(rest, true)}`;
}

function formatBelow1000(value: number, final: boolean): string {
  if (value < 100) return formatBelow100(value, final);
  const hundreds = Math.floor(value / 100);
  const rest = value % 100;
  const cent = hundreds > 1 && rest === 0 && final ? 'cents' : 'cent';
  const head = hundreds === 1 ? cent : `${UNIT_WORDS[hundreds]} ${cent}`;
  if (rest === 0) return head;
  return `${head} ${formatBelow100(rest, true)}`;
}

function formatBelow100(value: number, final: boolean): string {
  if (value < 20) return value < 10 ? UNIT_WORDS[value]! : TEEN_WORDS[value - 10]!;
  if (value < 70) return formatTen(value, ['vingt', 'trente', 'quarante', 'cinquante', 'soixante'][Math.floor(value / 10) - 2]!);
  if (value < 80) {
    if (value === 71) return 'soixante et onze';
    const rest = formatBelow100(value - 60, true);
    return `soixante-${rest}`;
  }
  if (value === 80) return final ? 'quatre-vingts' : 'quatre-vingt';
  const rest = formatBelow100(value - 80, true);
  return `quatre-vingt-${rest}`;
}

function formatTen(value: number, name: string): string {
  const unit = value % 10;
  if (unit === 0) return name;
  if (unit === 1) return `${name} et un`;
  return `${name}-${UNIT_WORDS[unit]}`;
}
