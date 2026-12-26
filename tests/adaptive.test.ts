import { describe, expect, it } from 'vitest';
import {
  buildProfile,
  classifyProblem,
  COOLDOWN,
  EMA_ALPHA,
  generateDrillProblem,
  isDistractionTime,
  MIN_OBSERVATIONS,
  patternWeight,
  problemFitsSettings,
  rankedProblems,
  RELATIVE_MAX,
  RELATIVE_MIN,
  relativeScore,
  samplingWeight,
  updateEma,
  WEIGHTED_SHARE,
} from '../src/adaptive';
import { parseHistory, serializeHistory } from '../src/history';
import { mulberry32 } from '../src/rng';
import { cloneSettings, defaultSettings, PRESETS } from '../src/settings';
import { generateStandard } from '../src/standard';
import type { QuestionRecord, SessionRecord, Settings } from '../src/types';

function session(questions: QuestionRecord[], patch: Partial<SessionRecord> = {}): SessionRecord {
  const settings = patch.settings ?? defaultSettings();
  return {
    id: patch.id ?? 'session-a',
    date: patch.date ?? '2026-12-09T12:00:00.000Z',
    mode: patch.mode ?? settings.mode,
    settings,
    score: questions.length,
    durationSec: settings.durationSec,
    elapsedMs: patch.elapsedMs ?? 120000,
    completed: true,
    questions,
  };
}

function mulSettings(): Settings {
  const settings = cloneSettings(defaultSettings());
  settings.adaptive = true;
  settings.standard.enabled = { add: false, sub: false, mul: true, div: false };
  settings.standard.ranges.mul = { leftMin: 2, leftMax: 12, rightMin: 2, rightMax: 12 };
  return settings;
}

function addSettings(): Settings {
  const settings = cloneSettings(defaultSettings());
  settings.adaptive = true;
  settings.standard.enabled = { add: true, sub: false, mul: false, div: false };
  settings.standard.ranges.add = { leftMin: 10, leftMax: 99, rightMin: 10, rightMax: 99 };
  return settings;
}

function timed(problem: string, operation: QuestionRecord['operation'], timeMs: number, answer: number): QuestionRecord {
  return { problem, operation, timeMs, answer };
}

describe('relative scoring', () => {
  it('scores against the user pace and clamps ordinary slow answers', () => {
    expect(relativeScore(1000, 1000)).toBe(1);
    expect(relativeScore(2000, 1000)).toBe(2);
    expect(relativeScore(100, 1000)).toBe(RELATIVE_MIN);
    expect(relativeScore(8000, 1000)).toBe(RELATIVE_MAX);
    expect(relativeScore(800, 0)).toBe(1);
  });

  it('treats interruption-length pauses as distractions rather than hard questions', () => {
    expect(isDistractionTime(45000, 2000)).toBe(true);
    expect(isDistractionTime(30000, 2000)).toBe(true);
    expect(isDistractionTime(18000, 2000)).toBe(true);
    expect(isDistractionTime(7000, 2000)).toBe(false);
    expect(isDistractionTime(14000, 2000)).toBe(false);
    expect(isDistractionTime(20000, 8000)).toBe(false);
  });

  it('lets a later faster time pull the moving average back down', () => {
    const slow = relativeScore(3000, 1000);
    let ema = updateEma(undefined, slow);
    expect(ema).toBe(slow);
    for (let i = 0; i < 8; i++) {
      ema = updateEma(ema, relativeScore(600, 1000));
    }
    expect(ema).toBeLessThan(1.2);
    expect(ema).toBeGreaterThan(RELATIVE_MIN);
    expect(updateEma(3, 1, EMA_ALPHA)).toBeCloseTo(EMA_ALPHA * 1 + (1 - EMA_ALPHA) * 3);
  });

  it('ignores a 45-second distraction so it does not raise that problem or pattern', () => {
    const baseline = [
      timed('2 × 2', 'mul', 2000, 4),
      timed('3 × 3', 'mul', 2100, 9),
      timed('4 × 4', 'mul', 1900, 16),
      timed('6 × 6', 'mul', 2000, 36),
    ];
    const interrupted = [...baseline, timed('8 × 7', 'mul', 45000, 56)];
    const focusedSlow = [...baseline, timed('8 × 7', 'mul', 7000, 56)];
    const ignored = buildProfile([session(interrupted)]);
    const learned = buildProfile([session(focusedSlow)]);
    const clean = buildProfile([session(baseline)]);

    expect(ignored.exact.has('8 × 7')).toBe(false);
    expect(ignored.patterns.get('mul:table:8')).toBe(clean.patterns.get('mul:table:8'));
    expect(ignored.patterns.get('mul:hard-factor')).toBe(clean.patterns.get('mul:hard-factor'));
    expect(ignored.standardObservations).toBe(clean.standardObservations);
    expect(learned.exact.get('8 × 7')?.ema).toBe(RELATIVE_MAX);
    expect(learned.patterns.get('mul:table:8') ?? 0).toBeGreaterThan(clean.patterns.get('mul:table:8') ?? 0);
  });
});

describe('pattern buckets', () => {
  it('classifies carry, borrow, tables, and chain shapes', () => {
    expect(classifyProblem('58 + 67', 'add')).toEqual(expect.arrayContaining(['op:add', 'add:carry']));
    expect(classifyProblem('21 + 12', 'add')).toEqual(expect.arrayContaining(['op:add', 'add:no-carry']));
    expect(classifyProblem('52 − 27', 'sub')).toEqual(expect.arrayContaining(['op:sub', 'sub:borrow']));
    expect(classifyProblem('58 − 27', 'sub')).toEqual(expect.arrayContaining(['op:sub', 'sub:no-borrow']));
    expect(classifyProblem('8 × 7', 'mul')).toEqual(
      expect.arrayContaining(['op:mul', 'mul:table:8', 'mul:table:7', 'mul:hard-factor']),
    );
    expect(classifyProblem('12 × 10', 'mul')).toEqual(expect.arrayContaining(['op:mul', 'mul:table:12', 'mul:round10']));
    expect(classifyProblem('12 × 10', 'mul')).not.toContain('mul:hard-factor');
    expect(classifyProblem('8 × 100', 'mul')).toEqual(expect.arrayContaining(['mul:round10']));
    expect(classifyProblem('8 × 100', 'mul')).not.toContain('mul:hard-factor');
    expect(classifyProblem('12 × 87', 'mul')).toEqual(expect.arrayContaining(['mul:table:12', 'mul:hard-factor']));
    expect(classifyProblem('12 × 87', 'mul')).not.toContain('mul:round10');
    expect(classifyProblem('40 + 18', 'add')).toContain('add:round10');
    expect(classifyProblem('70 − 20', 'sub')).toContain('sub:round10');
    expect(classifyProblem('56 ÷ 8', 'div')).toEqual(
      expect.arrayContaining(['op:div', 'div:table:8', 'div:hard-divisor']),
    );
    expect(classifyProblem('120 ÷ 10', 'div')).toContain('div:round10');
    expect(classifyProblem('47 + 38 × 2', 'chain')).toEqual(
      expect.arrayContaining(['chain:count:2', 'chain:plain', 'chain:mixed', 'chain:has:+', 'chain:has:*']),
    );
    expect(classifyProblem('(125 − 48) ÷ 7', 'chain')).toEqual(
      expect.arrayContaining(['chain:parens', 'chain:has:-', 'chain:has:/']),
    );
  });
});

describe('range and operation filtering', () => {
  it('replays an exact problem only when it still fits the current ranges and operations', () => {
    const zetamac = defaultSettings();
    expect(problemFitsSettings('58 + 67', 'add', zetamac)).toBe(true);
    expect(problemFitsSettings('8 × 7', 'mul', zetamac)).toBe(true);
    expect(problemFitsSettings('125 − 48', 'sub', zetamac)).toBe(true);
    expect(problemFitsSettings('56 ÷ 8', 'div', zetamac)).toBe(true);

    const fourDigit = PRESETS.find((preset) => preset.id === 'four-digit')!.settings;
    expect(problemFitsSettings('58 + 67', 'add', fourDigit)).toBe(false);
    expect(problemFitsSettings('1200 + 3400', 'add', fourDigit)).toBe(true);
    expect(problemFitsSettings('8 × 7', 'mul', fourDigit)).toBe(false);

    const addOnly = cloneSettings(zetamac);
    addOnly.standard.enabled = { add: true, sub: false, mul: false, div: false };
    expect(problemFitsSettings('8 × 7', 'mul', addOnly)).toBe(false);
    expect(problemFitsSettings('58 + 67', 'add', addOnly)).toBe(true);
  });

  it('accepts a chain only when operators, range, and parentheses still match', () => {
    const chains = cloneSettings(PRESETS.find((preset) => preset.id === 'chains')!.settings);
    expect(problemFitsSettings('12 + 8 × 2', 'chain', chains)).toBe(true);
    expect(problemFitsSettings('12 + 8', 'chain', chains)).toBe(false);
    expect(problemFitsSettings('(12 + 8) × 2', 'chain', chains)).toBe(false);

    const hard = cloneSettings(PRESETS.find((preset) => preset.id === 'hard-chains')!.settings);
    expect(problemFitsSettings('(12 + 8) × 2 + 3', 'chain', hard)).toBe(true);
    expect(problemFitsSettings('12 + 8 × 2 + 3', 'chain', hard)).toBe(false);
    expect(problemFitsSettings('(80 + 8) × 2 + 3', 'chain', hard)).toBe(false);
  });
});

describe('adaptive sampling', () => {
  it('falls back to the ordinary generator when adaptive weighting is off', () => {
    const settings = defaultSettings();
    const rngA = mulberry32(11);
    const rngB = mulberry32(11);
    const profile = buildProfile([]);
    for (let i = 0; i < 20; i++) {
      expect(generateDrillProblem(settings, rngA, profile, [])).toEqual(generateStandard(settings.standard, rngB));
    }
  });

  it('uses uniform picks when there is too little timing data', () => {
    const settings = mulSettings();
    const profile = buildProfile([
      session([timed('8 × 7', 'mul', 4000, 56), timed('2 × 2', 'mul', 400, 4)]),
    ]);
    expect(profile.standardObservations).toBeLessThan(MIN_OBSERVATIONS);
    const rng = mulberry32(3);
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const problem = generateDrillProblem(settings, rng, profile, []);
      expect(problem.operation).toBe('mul');
      seen.add(problem.prompt);
    }
    expect(seen.size).toBeGreaterThan(8);
  });

  it('does not repeat a problem from the recent cooldown window when the pool is large enough', () => {
    const settings = addSettings();
    settings.standard.ranges.add = { leftMin: 2, leftMax: 6, rightMin: 2, rightMax: 6 };
    const profile = buildProfile([]);
    const rng = mulberry32(21);
    const recent: string[] = [];
    for (let i = 0; i < 80; i++) {
      const problem = generateDrillProblem(settings, rng, profile, recent);
      expect(recent.slice(-COOLDOWN)).not.toContain(problem.prompt);
      recent.push(problem.prompt);
    }
  });

  it('never replays an out-of-range exact problem after the preset changes', () => {
    const history = session(
      Array.from({ length: 12 }, () => timed('8 × 7', 'mul', 3500, 56)).concat(
        Array.from({ length: 12 }, (_, n) => timed(`${n + 2} + ${n + 3}`, 'add', 700, 2 * n + 5)),
      ),
    );
    const profile = buildProfile([history]);
    const fourDigit = cloneSettings(PRESETS.find((preset) => preset.id === 'four-digit')!.settings);
    fourDigit.adaptive = true;
    const rng = mulberry32(9);
    for (let i = 0; i < 60; i++) {
      const problem = generateDrillProblem(fourDigit, rng, profile, []);
      expect(problem.prompt).not.toBe('8 × 7');
      expect(problemFitsSettings(problem.prompt, problem.operation, fourDigit)).toBe(true);
    }
  });

  it('shows slow exact problems and their patterns more often than uniform sampling', () => {
    const settings = mulSettings();
    const questions: QuestionRecord[] = [];
    for (let n = 2; n <= 12; n++) {
      questions.push(timed(`${n} × 3`, 'mul', 500, n * 3));
      questions.push(timed(`3 × ${n}`, 'mul', 520, n * 3));
    }
    for (let i = 0; i < 10; i++) {
      questions.push(timed('8 × 7', 'mul', 2800, 56));
      questions.push(timed('7 × 8', 'mul', 2700, 56));
      questions.push(timed('9 × 6', 'mul', 2600, 54));
    }
    const profile = buildProfile([session(questions)]);
    expect(profile.standardObservations).toBeGreaterThanOrEqual(MIN_OBSERVATIONS);

    const adaptiveRng = mulberry32(42);
    const uniformRng = mulberry32(42);
    let adaptiveExact = 0;
    let uniformExact = 0;
    let adaptiveHard = 0;
    let uniformHard = 0;
    const samples = 1200;
    const recent: string[] = [];
    for (let i = 0; i < samples; i++) {
      const adaptive = generateDrillProblem(settings, adaptiveRng, profile, recent);
      recent.push(adaptive.prompt);
      if (adaptive.prompt === '8 × 7' || adaptive.prompt === '7 × 8') adaptiveExact += 1;
      if (/[789]|11|12/.test(adaptive.prompt)) adaptiveHard += 1;

      const uniform = generateStandard(settings.standard, uniformRng);
      if (uniform.prompt === '8 × 7' || uniform.prompt === '7 × 8') uniformExact += 1;
      if (/[789]|11|12/.test(uniform.prompt)) uniformHard += 1;
    }
    expect(adaptiveExact).toBeGreaterThan(uniformExact * 2);
    expect(adaptiveHard).toBeGreaterThan(uniformHard);
  });

  it('makes carry additions more common after slow carry practice', () => {
    const settings = addSettings();
    const questions: QuestionRecord[] = [];
    for (let i = 0; i < 12; i++) {
      questions.push(timed('21 + 12', 'add', 500, 33));
      questions.push(timed('32 + 13', 'add', 520, 45));
      questions.push(timed('58 + 67', 'add', 2400, 125));
      questions.push(timed('49 + 36', 'add', 2300, 85));
    }
    const profile = buildProfile([session(questions)]);
    const rng = mulberry32(17);
    let carry = 0;
    const samples = 800;
    const recent: string[] = [];
    for (let i = 0; i < samples; i++) {
      const problem = generateDrillProblem(settings, rng, profile, recent);
      recent.push(problem.prompt);
      if (classifyProblem(problem.prompt, 'add').includes('add:carry')) carry += 1;
    }

    const uniformRng = mulberry32(17);
    let uniformCarry = 0;
    for (let i = 0; i < samples; i++) {
      const problem = generateStandard(settings.standard, uniformRng);
      if (classifyProblem(problem.prompt, 'add').includes('add:carry')) uniformCarry += 1;
    }
    expect(carry).toBeGreaterThan(uniformCarry);
  });

  it('replays a slow chain that still matches the current chain setup', () => {
    const settings = cloneSettings(PRESETS.find((preset) => preset.id === 'chains')!.settings);
    settings.adaptive = true;
    const questions: QuestionRecord[] = [];
    for (let i = 0; i < 10; i++) {
      questions.push(timed('12 + 8 × 2', 'chain', 4000, 28));
      questions.push(timed('9 + 6 + 3', 'chain', 900, 18));
    }
    const profile = buildProfile([session(questions, { settings, mode: 'chain' })]);
    const rng = mulberry32(5);
    let hits = 0;
    const recent: string[] = [];
    for (let i = 0; i < 200; i++) {
      const problem = generateDrillProblem(settings, rng, profile, recent);
      recent.push(problem.prompt);
      expect(problem.operation).toBe('chain');
      expect(problemFitsSettings(problem.prompt, 'chain', settings)).toBe(true);
      if (problem.prompt === '12 + 8 × 2') hits += 1;
    }
    expect(hits).toBeGreaterThan(2);
  });

  it('keeps 12 × 10 rare even when 12 × 87 is slow', () => {
    expect(WEIGHTED_SHARE).toBe(0.75);
    const settings = cloneSettings(defaultSettings());
    settings.adaptive = true;
    settings.standard.enabled = { add: false, sub: false, mul: true, div: false };
    const questions: QuestionRecord[] = [];
    for (let i = 0; i < 8; i++) {
      questions.push(timed('6 × 14', 'mul', 1000, 84));
      questions.push(timed('9 × 13', 'mul', 1100, 117));
      questions.push(timed('12 × 10', 'mul', 250, 120));
      questions.push(timed('8 × 10', 'mul', 280, 80));
      questions.push(timed('12 × 87', 'mul', 3200, 1044));
    }
    const profile = buildProfile([session(questions)]);
    expect(profile.exact.get('12 × 10')?.ema).toBeLessThan(0.9);
    expect(patternWeight(profile, { prompt: '12 × 10', answer: 120, operation: 'mul' })).toBeLessThan(
      patternWeight(profile, { prompt: '12 × 87', answer: 1044, operation: 'mul' }) / 8,
    );

    const adaptiveRng = mulberry32(23);
    const uniformRng = mulberry32(23);
    let adaptiveEasy = 0;
    let uniformEasy = 0;
    let adaptiveHard = 0;
    const samples = 1600;
    const recent: string[] = [];
    for (let i = 0; i < samples; i++) {
      const adaptive = generateDrillProblem(settings, adaptiveRng, profile, recent);
      recent.push(adaptive.prompt);
      if (classifyProblem(adaptive.prompt, 'mul').includes('mul:round10')) adaptiveEasy += 1;
      if (adaptive.prompt === '12 × 87') adaptiveHard += 1;

      const uniform = generateStandard(settings.standard, uniformRng);
      if (classifyProblem(uniform.prompt, 'mul').includes('mul:round10')) uniformEasy += 1;
    }
    expect(adaptiveEasy).toBeLessThan(uniformEasy / 2);
    expect(adaptiveHard).toBeGreaterThan(recent.filter((prompt) => prompt === '12 × 10').length);
  });
});

describe('history-backed memory', () => {
  it('rebuilds the same profile from exported and imported history', () => {
    const original = [
      session(
        [timed('58 + 67', 'add', 2200, 125), timed('8 × 7', 'mul', 1800, 56), timed('21 + 12', 'add', 600, 33)],
        { id: 'one' },
      ),
    ];
    const restored = parseHistory(serializeHistory(original));
    expect(buildProfile(restored).exact.get('58 + 67')?.ema).toBe(buildProfile(original).exact.get('58 + 67')?.ema);
    expect(buildProfile(restored).patterns.get('add:carry')).toBe(buildProfile(original).patterns.get('add:carry'));
  });

  it('learns from later live answers in the current drill', () => {
    const history = [session([timed('2 × 2', 'mul', 500, 4), timed('3 × 3', 'mul', 500, 9), timed('4 × 4', 'mul', 500, 16)])];
    const live = [timed('8 × 7', 'mul', 2500, 56)];
    const before = buildProfile(history);
    const after = buildProfile(history, live);
    expect(before.exact.has('8 × 7')).toBe(false);
    expect(after.exact.get('8 × 7')?.ema).toBeGreaterThan(1.5);
    expect(after.standardObservations).toBe(before.standardObservations + 1);
  });
});

describe('problem difficulty ranking', () => {
  it('returns nothing for empty history', () => {
    expect(rankedProblems([])).toEqual([]);
  });

  it('ranks answered problems by the adaptive profile score, hardest first', () => {
    const questions = [
      timed('2 × 2', 'mul', 500, 4),
      timed('3 × 3', 'mul', 520, 9),
      timed('4 × 4', 'mul', 480, 16),
      timed('8 × 7', 'mul', 2800, 56),
      timed('8 × 7', 'mul', 2600, 56),
      timed('6 × 6', 'mul', 500, 36),
    ];
    const history = [session(questions)];
    const profile = buildProfile(history);
    const ranked = rankedProblems(history);
    expect(ranked[0]?.problem).toBe('8 × 7');
    expect(ranked[0]?.relativeScore).toBe(profile.exact.get('8 × 7')?.ema);
    expect(ranked[0]?.answer).toBe(56);
    expect(ranked[0]?.observations).toBe(2);
    expect(ranked[0]?.avgMs).toBe(2700);
    expect(ranked.map((row) => row.relativeScore)).toEqual(
      [...ranked.map((row) => row.relativeScore)].sort((a, b) => b - a),
    );
    expect(samplingWeight(ranked[0]!.relativeScore)).toBeGreaterThan(samplingWeight(ranked[ranked.length - 1]!.relativeScore));
    expect(rankedProblems(history, { order: 'easiest' })[0]?.problem).not.toBe('8 × 7');
    expect(rankedProblems(history, { operation: 'add' })).toEqual([]);
    expect(rankedProblems(history, { operation: 'mul' }).map((row) => row.problem)).toEqual(
      ranked.map((row) => row.problem),
    );
  });

  it('ignores distraction outliers so a 45-second pause does not rank as hardest', () => {
    const baseline = [
      timed('2 × 2', 'mul', 2000, 4),
      timed('3 × 3', 'mul', 2100, 9),
      timed('4 × 4', 'mul', 1900, 16),
      timed('6 × 6', 'mul', 2000, 36),
      timed('8 × 7', 'mul', 7000, 56),
    ];
    const interrupted = [...baseline, timed('9 × 9', 'mul', 45000, 81)];
    const ranked = rankedProblems([session(interrupted)]);
    expect(ranked.some((row) => row.problem === '9 × 9')).toBe(false);
    expect(ranked[0]?.problem).toBe('8 × 7');
    expect(ranked[0]?.relativeScore).toBe(buildProfile([session(interrupted)]).exact.get('8 × 7')?.ema);
  });
});
