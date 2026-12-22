import { describe, expect, it } from 'vitest';
import {
  SPEECH_REPEAT_MS,
  canonicalTranscript,
  emptySpeechCursor,
  formatFrenchNumber,
  frenchNumberCanGrow,
  parseFrenchNumber,
  sealSpeech,
  stepSpeech,
} from '../src/french';
import { frenchNumberGrammar, frenchNumberPhrases } from '../src/french-grammar';
import { mulberry32 } from '../src/rng';

function parse(text: string): number | null {
  return parseFrenchNumber(text);
}

describe('parseFrenchNumber', () => {
  it('reads digits, including spaced and leading zeros', () => {
    expect(parse('0')).toBe(0);
    expect(parse('42')).toBe(42);
    expect(parse('4 2')).toBe(42);
    expect(parse('200')).toBe(200);
    expect(parse('0007')).toBe(7);
    expect(parse('999999')).toBe(999999);
    expect(parse('moins 12')).toBe(-12);
  });

  it('reads the units, teens, and tens', () => {
    const words: Array<[string, number]> = [
      ['zéro', 0],
      ['zero', 0],
      ['un', 1],
      ['une', 1],
      ['deux', 2],
      ['dix', 10],
      ['onze', 11],
      ['seize', 16],
      ['dix-sept', 17],
      ['dix huit', 18],
      ['dix-neuf', 19],
      ['vingt', 20],
      ['vingt et un', 21],
      ['vingt-et-une', 21],
      ['vingt-deux', 22],
      ['trente et un', 31],
      ['quarante-deux', 42],
      ['cinquante', 50],
      ['soixante-neuf', 69],
    ];
    for (const [text, value] of words) expect(parse(text), text).toBe(value);
  });

  it('reads the French seventies, eighties, and nineties', () => {
    const words: Array<[string, number]> = [
      ['soixante-dix', 70],
      ['soixante dix', 70],
      ['soixante et onze', 71],
      ['soixante-et-onze', 71],
      ['soixante onze', 71],
      ['soixante-douze', 72],
      ['soixante-dix-sept', 77],
      ['soixante-dix-neuf', 79],
      ['quatre-vingts', 80],
      ['quatre vingts', 80],
      ['quatre-vingt', 80],
      ['quatre vingt', 80],
      ['quatre-vingt-un', 81],
      ['quatre-vingt-et-un', 81],
      ['quatre-vingt-douze', 92],
      ['quatre vingt douze', 92],
      ['quatre-vingt-dix', 90],
      ['quatre-vingt-onze', 91],
      ['quatre-vingt-dix-sept', 97],
      ['quatre-vingt-dix-neuf', 99],
    ];
    for (const [text, value] of words) expect(parse(text), text).toBe(value);
  });

  it('reads Belgian and Swiss tens', () => {
    expect(parse('septante')).toBe(70);
    expect(parse('septante et un')).toBe(71);
    expect(parse('septante-deux')).toBe(72);
    expect(parse('huitante')).toBe(80);
    expect(parse('octante')).toBe(80);
    expect(parse('nonante')).toBe(90);
    expect(parse('nonante-deux')).toBe(92);
  });

  it('reads hundreds, thousands, and the top of the range', () => {
    const words: Array<[string, number]> = [
      ['cent', 100],
      ['cents', 100],
      ['cent un', 101],
      ['cent et un', 101],
      ['cent vingt', 120],
      ['deux cents', 200],
      ['deux cent', 200],
      ['deux cent un', 201],
      ['deux cents trois', 203],
      ['neuf cent quatre-vingt-dix-neuf', 999],
      ['mille', 1000],
      ['mil', 1000],
      ['un mille', 1000],
      ['mille un', 1001],
      ['mille et un', 1001],
      ['deux mille', 2000],
      ['deux mille quarante-deux', 2042],
      ['cent mille', 100000],
      ['deux cent mille', 200000],
      ['quatre-vingt mille', 80000],
      ['quatre-vingts mille', 80000],
      ['neuf cent quatre-vingt-dix-neuf mille neuf cent quatre-vingt-dix-neuf', 999999],
    ];
    for (const [text, value] of words) expect(parse(text), text).toBe(value);
  });

  it('reads negative numbers', () => {
    expect(parse('moins trois')).toBe(-3);
    expect(parse('moins cent vingt')).toBe(-120);
    expect(parse('moins quatre-vingt-douze')).toBe(-92);
    expect(parse('moins zéro')).toBe(0);
    expect(parse('moins')).toBeNull();
  });

  it('uses cent and vingt homophones only inside a real number', () => {
    expect(parse('deux sans')).toBe(200);
    expect(parse('deux sang trois')).toBe(203);
    expect(parse('sens vingt')).toBe(120);
    expect(parse('quatre vin')).toBe(80);
    expect(parse('quatre vins')).toBe(80);
    expect(parse('vin et un')).toBe(21);
    expect(parse('sans')).toBeNull();
    expect(parse('sang')).toBeNull();
    expect(parse('sens')).toBeNull();
    expect(parse('sent')).toBeNull();
    expect(parse('vin')).toBeNull();
    expect(parse('vins')).toBeNull();
    expect(parse('vint')).toBeNull();
    expect(parse('vain')).toBeNull();
    expect(parse('cette')).toBeNull();
    expect(parse('cet')).toBeNull();
    expect(parse('si')).toBeNull();
    expect(parse('de')).toBeNull();
    expect(parse('est')).toBeNull();
    expect(parse('moi')).toBeNull();
    expect(parse('mois')).toBeNull();
    expect(parse('oui')).toBeNull();
  });

  it('rejects incomplete phrases, false compounds, and leftover words', () => {
    const rejected = [
      '',
      '   ',
      'et',
      'et un',
      'vingt et',
      'soixante et',
      'vingt et deux',
      'quatre deux',
      'vingt dix',
      'dix cinq',
      'dix-cinq',
      'vingts',
      'cent cent',
      'mille mille',
      'trois quatre',
      'bonjour',
      'quarante deux s il vous plait',
      'moins et un',
    ];
    for (const text of rejected) expect(parse(text), text).toBeNull();
  });

  it('ignores fillers and punctuation around a number', () => {
    expect(parse('euh quarante-deux')).toBe(42);
    expect(parse('alors, vingt et un.')).toBe(21);
    expect(parse('hum quatre-vingts !')).toBe(80);
  });

  it('reads formatted digits and a short lead-in from cloud transcripts', () => {
    expect(parse('94.')).toBe(94);
    expect(parse('1 240')).toBe(1240);
    expect(parse('1,240')).toBe(1240);
    expect(parse('1.240')).toBe(1240);
    expect(parse('1.5')).toBeNull();
    expect(parse('1,5')).toBeNull();
    expect(parse('1.24')).toBeNull();
    expect(parse('1,24')).toBeNull();
    expect(parse('1,240,000')).toBe(1240000);
    expect(parse('1 240 000')).toBe(1240000);
    expect(parse('-15')).toBe(-15);
    expect(parse('−15')).toBe(-15);
    expect(parse('moins 15')).toBe(-15);
    expect(parse('quatre-vingt-quatorze !')).toBe(94);
    expect(parse("C'est 399.")).toBe(399);
    expect(parse('C’est 399.')).toBe(399);
    expect(parse('= 42')).toBe(42);
    expect(parse("C'est -15")).toBe(-15);
    expect(parse('4 2')).toBe(42);
    expect(parse('bonjour 42')).toBeNull();
    expect(parse('quarante deux s il vous plait')).toBeNull();
    expect(canonicalTranscript("C'est 399.")).toBe('c est 399');
    expect(canonicalTranscript('-15')).toBe('moins 15');
  });

  it('round-trips every value through 20,000 and the awkward edges above that', () => {
    for (let value = 0; value <= 20000; value += 1) {
      expect(parse(formatFrenchNumber(value)), String(value)).toBe(value);
      expect(parse(formatFrenchNumber(value).replace(/-/g, ' ')), `spaced ${value}`).toBe(value);
    }
    for (let value = 20001; value <= 999999; value += 997) {
      expect(parse(formatFrenchNumber(value)), String(value)).toBe(value);
    }
    const random = mulberry32(42);
    for (let i = 0; i < 400; i += 1) {
      const value = Math.floor(random() * 1_000_000);
      expect(parse(formatFrenchNumber(value)), String(value)).toBe(value);
    }
    for (const value of [99999, 100000, 100001, 250000, 80000, 80080, 999999]) {
      expect(parse(formatFrenchNumber(value)), String(value)).toBe(value);
    }
  });
});

describe('French number grammar', () => {
  it('keeps every phrase inside the parser', () => {
    const phrases = frenchNumberPhrases();
    expect(phrases.length).toBeGreaterThan(100);
    expect(phrases.length).toBeLessThan(500);
    const grammar = JSON.parse(frenchNumberGrammar()) as string[];
    expect(grammar).toEqual(phrases);
    for (const phrase of phrases) {
      expect(parse(phrase), phrase).not.toBeNull();
    }
    expect(phrases).toContain('soixante-dix');
    expect(phrases).toContain('soixante et onze');
    expect(phrases).toContain('quatre-vingts');
    expect(phrases).toContain('quatre-vingt-douze');
    expect(phrases).toContain('quatre-vingt-quatorze');
    expect(phrases).toContain('mille');
    expect(phrases).not.toContain('[unk]');
    expect(phrases).not.toContain('quatre-cents');
    expect(phrases).not.toContain('huitante');
    expect(phrases).toContain('quatre cents');
    expect(phrases).toContain('cent quatre-vingt-dix-neuf');
    expect(phrases).toContain('cent onze');
    expect(phrases).toContain('deux cent');
    expect(phrases).toContain('trois cent');
    expect(phrases).toContain('mille un');
    expect(phrases).toContain('mille vingt');
    expect(phrases).not.toContain('trois cent quatre-vingt-dix-neuf');
    expect(phrases).not.toContain('trois-cent-quatre-vingt-dix-neuf');
    expect(phrases).not.toContain('cent-quatre-vingt-dix-neuf');
    expect(parse('soixante-dix')).toBe(70);
    expect(parse('quatre-vingt-douze')).toBe(92);
    expect(parse('quatre-vingt-quatorze')).toBe(94);
    expect(parse('trois cent quatre-vingt-dix-neuf')).toBe(399);
    expect(parse('deux cent un')).toBe(201);
    expect(parse('cent onze')).toBe(111);
    for (let value = 0; value <= 99; value += 1) {
      const spoken = formatFrenchNumber(value).replace(/-/g, ' ');
      expect(phrases, spoken).toContain(spoken);
    }
    for (let value = 100; value <= 199; value += 1) {
      const spoken = formatFrenchNumber(value).replace(/-/g, ' ');
      expect(phrases, spoken).toContain(spoken);
    }
    for (let value = 1000; value <= 1020; value += 1) {
      const spoken = formatFrenchNumber(value).replace(/-/g, ' ');
      expect(phrases, spoken).toContain(spoken);
    }
  });
});

describe('spoken answer matching', () => {
  const cursor = emptySpeechCursor();

  it('advances on a partial as soon as the number is complete', () => {
    const step = stepSpeech(cursor, 'quarante', 42, 'partial', 0);
    expect(step.matched).toBe(false);
    expect(step.value).toBe(40);
    expect(step.heard).toBe('quarante');
    const next = stepSpeech(step.cursor, 'quarante deux', 42, 'partial', 50);
    expect(next.matched).toBe(true);
    expect(next.value).toBe(42);
    expect(next.heard).toBe('quarante deux');
  });

  it('does not let the matched utterance answer the next question', () => {
    const first = stepSpeech(cursor, 'quarante-deux', 42, 'partial', 0);
    expect(first.matched).toBe(true);
    const repeat = stepSpeech(first.cursor, 'quarante deux', 7, 'partial', 20);
    expect(repeat.matched).toBe(false);
    const extended = stepSpeech(repeat.cursor, 'quarante deux sept', 7, 'partial', 40);
    expect(extended.matched).toBe(true);
    expect(extended.heard).toContain('sept');
  });

  it('reads a new phrase on the next question when the previous partial never finalized', () => {
    const previous = { taken: 'sept', suppressText: '', suppressUntil: 0 };
    const next = stepSpeech(previous, 'quinze', 15, 'partial', 40);
    expect(next.value).toBe(15);
    expect(next.matched).toBe(true);
  });

  it('reads a new compound in full when it starts with the previous answer', () => {
    const previous = { taken: 'trois', suppressText: '', suppressUntil: 0 };
    const next = stepSpeech(previous, 'trois cent quatre-vingt-dix-neuf', 399, 'partial', 40);
    expect(next.value).toBe(399);
    expect(next.matched).toBe(true);
    const hundreds = stepSpeech({ taken: 'deux', suppressText: '', suppressUntil: 0 }, 'deux cents', 200, 'partial', 40);
    expect(hundreds.value).toBe(200);
    const teen = stepSpeech({ taken: 'cent', suppressText: '', suppressUntil: 0 }, 'cent onze', 111, 'partial', 40);
    expect(teen.value).toBe(111);
  });

  it('ignores a revision of an answer that was already accepted', () => {
    const accepted = stepSpeech(cursor, 'quarante deux', 42, 'partial', 0);
    const revised = stepSpeech(accepted.cursor, 'quarante douze', 92, 'partial', 30);
    expect(revised.matched).toBe(false);
    expect(revised.cursor.taken).toBe(accepted.cursor.taken);
  });

  it('closes the utterance on a final result and ignores an immediate duplicate', () => {
    const accepted = stepSpeech(cursor, 'douze', 12, 'partial', 0);
    const closed = stepSpeech(accepted.cursor, 'douze', 12, 'final', 100);
    expect(closed.matched).toBe(false);
    expect(closed.cursor.taken).toBe('');
    const stale = stepSpeech(closed.cursor, 'douze', 12, 'partial', 100 + SPEECH_REPEAT_MS - 1);
    expect(stale.matched).toBe(false);
    const again = stepSpeech(closed.cursor, 'douze', 12, 'partial', 100 + SPEECH_REPEAT_MS);
    expect(again.matched).toBe(true);
  });

  it('treats a new wording after the pause as a fresh answer', () => {
    const closed = stepSpeech(cursor, 'vingt', 20, 'final', 0);
    expect(closed.matched).toBe(true);
    const next = stepSpeech(closed.cursor, 'vingt et un', 21, 'partial', 50);
    expect(next.matched).toBe(true);
  });

  it('resets when the recognizer goes quiet', () => {
    const accepted = stepSpeech(cursor, 'douze', 12, 'partial', 0);
    const quiet = stepSpeech(accepted.cursor, '', 12, 'partial', 10);
    expect(quiet.cursor).toEqual(emptySpeechCursor());
    const again = stepSpeech(quiet.cursor, 'douze', 12, 'partial', 20);
    expect(again.matched).toBe(true);
  });

  it('seals the live hypothesis when the keyboard answers first', () => {
    const heard = stepSpeech(cursor, 'douze', 9, 'partial', 0);
    expect(heard.matched).toBe(false);
    const sealed = sealSpeech(heard.cursor, 'douze', 5);
    const carried = stepSpeech(sealed, 'douze', 12, 'partial', 10);
    expect(carried.matched).toBe(false);
    const added = stepSpeech(carried.cursor, 'douze quatre', 4, 'partial', 30);
    expect(added.matched).toBe(true);
  });

  it('reports a wrong or negative number without treating it as the answer', () => {
    const wrong = stepSpeech(cursor, 'douze', 15, 'partial', 0);
    expect(wrong.matched).toBe(false);
    expect(wrong.value).toBe(12);
    const negative = stepSpeech(cursor, 'moins douze', -12, 'partial', 0);
    expect(negative.matched).toBe(true);
    expect(negative.value).toBe(-12);
  });

  it('matches a final result that never had a partial', () => {
    const step = stepSpeech(cursor, 'euh, soixante et onze', 71, 'final', 0);
    expect(step.matched).toBe(true);
    expect(canonicalTranscript('euh, soixante et onze')).toBe('euh soixante et onze');
  });

  it('waits while a longer number is still incomplete', () => {
    expect(stepSpeech(cursor, 'deux', 200, 'partial', 0).matched).toBe(false);
    expect(stepSpeech(cursor, 'deux cent', 200, 'partial', 0).matched).toBe(true);
    expect(stepSpeech(cursor, 'vingt', 21, 'partial', 0).matched).toBe(false);
    expect(stepSpeech(cursor, 'vingt et', 21, 'partial', 0).matched).toBe(false);
    expect(stepSpeech(cursor, 'vingt et un', 21, 'partial', 0).matched).toBe(true);
    expect(stepSpeech(cursor, 'quatre', 80, 'partial', 0).matched).toBe(false);
    expect(stepSpeech(cursor, 'quatre-vingts', 80, 'partial', 0).matched).toBe(true);
  });

  it('keeps a scripted drill from carrying one answer into the next', () => {
    const script: Array<[string, 'partial' | 'final', number]> = [
      ['quarante', 'partial', 42],
      ['quarante deux', 'partial', 42],
      ['quarante deux', 'partial', 7],
      ['quarante deux sept', 'partial', 7],
      ['quarante deux sept', 'final', 7],
      ['quarante deux sept', 'partial', 7],
      ['trois', 'partial', 3],
    ];
    let state = emptySpeechCursor();
    const matchedAt: number[] = [];
    script.forEach(([text, phase, target], index) => {
      const step = stepSpeech(state, text, target, phase, index * 30);
      if (step.matched) matchedAt.push(index);
      state = step.cursor;
    });
    expect(matchedAt).toEqual([1, 3, 6]);
  });
});

describe('numbers that can still grow', () => {
  it('holds stems and types a finished number at once', () => {
    for (const open of ['cent', 'cents', 'mille', 'deux', 'trois', 'quatre', 'sept', 'dix', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'septante', 'quatre vingt', 'soixante dix', 'deux cent', 'trois cent', 'mille deux', 'moins cent']) {
      expect(frenchNumberCanGrow(open), open).toBe(true);
    }
    for (const closed of ['quinze', 'zéro', 'cent onze', 'quarante deux', 'quatre vingt douze', 'quatre vingts', 'dix sept', 'vingt et un', 'soixante et onze', 'deux cent un', 'trois cent quatre vingt dix neuf']) {
      expect(frenchNumberCanGrow(closed), closed).toBe(false);
    }
  });
});
