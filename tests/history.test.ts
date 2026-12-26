import { describe, expect, it } from 'vitest';
import {
  countedHistory,
  loadHistory,
  mergeHistory,
  parseHistory,
  saveHistory,
  scoreSeries,
  serializeHistory,
  sessionScoreText,
  sessionSignature,
  slowestOperations,
  twoMinuteChunks,
} from '../src/history';
import { defaultSettings } from '../src/settings';
import type { SessionRecord, Settings } from '../src/types';
import { memory } from './memory';

function session(patch: Partial<SessionRecord> = {}): SessionRecord {
  const settings = patch.settings ?? defaultSettings();
  const questions = patch.questions ?? [
    { problem: '2 + 2', operation: 'add' as const, timeMs: 800, answer: 4 },
  ];
  return {
    id: patch.id ?? 'session-a',
    date: patch.date ?? '2026-12-09T12:00:00.000Z',
    mode: patch.mode ?? settings.mode,
    settings,
    score: patch.score ?? questions.length,
    durationSec: patch.durationSec ?? settings.durationSec,
    elapsedMs: patch.elapsedMs ?? 120000,
    completed: patch.completed ?? true,
    questions,
  };
}

describe('history import and export', () => {
  it('round-trips sessions through JSON', () => {
    const original = [
      session(),
      session({
        id: 'session-b',
        date: '2026-12-09T12:05:00.000Z',
        questions: [
          { problem: '8 × 7', operation: 'mul', timeMs: 1400, answer: 56 },
          { problem: '20 ÷ 4', operation: 'div', timeMs: 900, answer: 5 },
        ],
      }),
    ];
    expect(parseHistory(serializeHistory(original))).toEqual(original);
  });

  it('merges imports without duplicating ids or identical sessions', () => {
    const first = session({ id: 'a' });
    const second = session({
      id: 'b',
      date: '2026-12-09T13:00:00.000Z',
      questions: [{ problem: '9 − 4', operation: 'sub', timeMs: 500, answer: 5 }],
    });
    const copy = { ...second, id: 'copy-of-b' };
    expect(sessionSignature(copy)).toBe(sessionSignature(second));

    const merged = mergeHistory([first], [second, { ...second }, copy, first]);
    expect(merged).toEqual([first, second]);
  });

  it('rejects malformed files', () => {
    expect(() => parseHistory('not json')).toThrow(/JSON/);
    expect(() => parseHistory('null')).toThrow(/history/);
    expect(() => parseHistory('{"version":1,"sessions":[{}]}')).toThrow();
    expect(() => parseHistory('{"version":2,"sessions":[]}')).toThrow(/version/);
  });

  it('saves and loads, and drops corrupt storage', () => {
    const store = memory();
    const sessions = [session({ id: 'stored' })];
    saveHistory(store, sessions);
    expect(loadHistory(store)).toEqual(sessions);

    const broken = memory({ 'zetamax.history.v1': '{bad' });
    expect(loadHistory(broken)).toEqual([]);
  });

  it('keeps valid stored sessions when another stored session is corrupt', () => {
    const first = session({ id: 'keep-a' });
    const second = session({
      id: 'keep-b',
      date: '2026-12-09T12:05:00.000Z',
      questions: [{ problem: '8 × 7', operation: 'mul', timeMs: 1400, answer: 56 }],
    });
    const mixed = JSON.stringify({
      version: 1,
      sessions: [first, { id: 'broken' }, second],
    });
    const store = memory({ 'zetamax.history.v1': mixed });
    expect(loadHistory(store)).toEqual(parseHistory(serializeHistory([first, second])));
    expect(() => parseHistory(mixed)).toThrow();
  });

  it('rejects non-integer ranges and a duration that does not match settings', () => {
    const valid = session({ id: 'ok' });
    const fractional = session({ id: 'frac' });
    fractional.settings = {
      ...fractional.settings,
      standard: {
        ...fractional.settings.standard,
        ranges: {
          ...fractional.settings.standard.ranges,
          add: { leftMin: 2.5, leftMax: 100, rightMin: 2, rightMax: 100 },
        },
      },
    };
    const mismatched = { ...session({ id: 'mismatch' }), durationSec: 60 };
    expect(() => parseHistory(serializeHistory([fractional]))).toThrow(/settings/);
    expect(() => parseHistory(JSON.stringify({ version: 1, sessions: [mismatched] }))).toThrow(/duration/);

    const mixed = JSON.stringify({
      version: 1,
      sessions: [valid, fractional, mismatched, session({ id: 'keep' })],
    });
    expect(loadHistory(memory({ 'zetamax.history.v1': mixed })).map((item) => item.id)).toEqual(['ok', 'keep']);
  });
});

describe('history summaries', () => {
  it('charts 2-minute pace and groups the same setup across durations', () => {
    const short: Settings = { ...defaultSettings(), durationSec: 30 };
    const otherSetup: Settings = {
      ...defaultSettings(),
      durationSec: 60,
      standard: {
        ...defaultSettings().standard,
        enabled: { add: true, sub: true, mul: false, div: false },
      },
    };
    const full = session({ id: 'full', date: '2026-12-09T12:00:00.000Z', score: 10, elapsedMs: 120_000 });
    const later = session({
      id: 'later',
      date: '2026-12-09T12:10:00.000Z',
      questions: [{ problem: '3 + 3', operation: 'add', timeMs: 400, answer: 6 }],
    });
    const shortRun = session({
      id: 'short',
      date: '2026-12-09T12:20:00.000Z',
      settings: short,
      durationSec: 30,
      elapsedMs: 30_000,
      questions: [{ problem: '4 + 1', operation: 'add', timeMs: 300, answer: 5 }],
    });
    const other = session({
      id: 'other',
      date: '2026-12-09T12:25:00.000Z',
      settings: otherSetup,
      durationSec: 60,
      elapsedMs: 60_000,
      questions: [{ problem: '9 + 1', operation: 'add', timeMs: 300, answer: 10 }],
    });
    const partial = session({
      id: 'partial',
      date: '2026-12-09T12:30:00.000Z',
      completed: false,
      elapsedMs: 45_000,
      score: 20,
      questions: Array.from({ length: 20 }, (_, index) => ({
        problem: `${index} + 1`,
        operation: 'add' as const,
        timeMs: 200,
        answer: index + 1,
      })),
    });

    const series = scoreSeries([later, partial, shortRun, other, full]);
    expect(series).toHaveLength(2);
    const classic = series.find((item) => item.label === 'Zetamac');
    expect(classic?.points.map((point) => point.score)).toEqual([10, 1, 4, 20 * (120_000 / 45_000)]);
    expect(classic?.points.map((point) => point.title)).toEqual(['10 / 2 min', '1 / 2 min', '4 / 2 min', '53.3 / 2 min']);
    const custom = series.find((item) => item.label !== 'Zetamac');
    expect(custom?.label).not.toMatch(/60s|2:00|∞/);
    expect(custom?.points.map((point) => point.score)).toEqual([2]);
    expect(series.reduce((count, item) => count + item.points.length, 0)).toBe(5);
  });

  it('plots 2-minute pace for 120s, shorter, longer, unlimited, and Esc-stopped sessions', () => {
    const twoMin = session({ id: 'two', date: '2026-12-09T12:00:00.000Z', score: 54, elapsedMs: 120_000 });
    const sprint = session({
      id: 'sprint',
      date: '2026-12-09T12:00:30.000Z',
      settings: { ...defaultSettings(), durationSec: 30 },
      durationSec: 30,
      score: 20,
      elapsedMs: 30_000,
    });
    const half = session({
      id: 'half',
      date: '2026-12-09T12:01:00.000Z',
      settings: { ...defaultSettings(), durationSec: 60 },
      durationSec: 60,
      score: 27,
      elapsedMs: 60_000,
    });
    const long = session({
      id: 'long',
      date: '2026-12-09T12:02:00.000Z',
      settings: { ...defaultSettings(), durationSec: 300 },
      durationSec: 300,
      elapsedMs: 300_000,
      questions: pacedQuestions(150, 2_000),
    });
    const unlimited = session({
      id: 'open',
      date: '2026-12-09T12:03:00.000Z',
      settings: { ...defaultSettings(), durationSec: null },
      durationSec: null,
      elapsedMs: 200_000,
      questions: pacedQuestions(80, 2_500),
    });
    const stopped = session({
      id: 'stopped',
      date: '2026-12-09T12:04:00.000Z',
      completed: false,
      score: 20,
      elapsedMs: 45_000,
    });

    const series = scoreSeries([twoMin, sprint, half, long, unlimited, stopped]);
    expect(series).toHaveLength(1);
    expect(series[0]?.label).toBe('Zetamac');
    const scores = series[0]?.points.map((point) => point.score) ?? [];
    expect(scores).toContain(54);
    expect(scores).toContain(80);
    expect(scores).toContain(20 * (120_000 / 45_000));
    expect(series[0]?.points.filter((point) => point.title.startsWith('0:00–2:00')).length).toBeGreaterThan(0);
    expect(series[0]?.points.some((point) => point.title.includes('2:00–4:00'))).toBe(true);
    expect(series[0]?.points.some((point) => point.title.includes('4:00–5:00'))).toBe(true);
  });

  it('shows 2-minute pace on history rows when the raw score is not already a 2-minute result', () => {
    expect(sessionScoreText(session({ score: 54, elapsedMs: 120_000 }))).toBe('54');
    expect(
      sessionScoreText(
        session({
          settings: { ...defaultSettings(), durationSec: 60 },
          durationSec: 60,
          score: 18,
          elapsedMs: 60_000,
        }),
      ),
    ).toBe('18 (36 / 2 min)');
    expect(sessionScoreText(session({ completed: false, score: 20, elapsedMs: 45_000 }))).toBe(
      '20 partial (53.3 / 2 min)',
    );
    expect(sessionScoreText(session({ score: 12, elapsedMs: 0 }))).toBe('12');
    expect(sessionScoreText(session({ score: 1, elapsedMs: 240_000 }))).toBe('1 (0.5 / 2 min)');
  });

  it('skips sessions with no elapsed time so the chart never plots NaN or Infinity', () => {
    const valid = session({ id: 'valid', score: 12, elapsedMs: 120_000 });
    const zero = session({ id: 'zero', date: '2026-12-09T12:01:00.000Z', score: 12, elapsedMs: 0 });
    const negative = session({ id: 'neg', date: '2026-12-09T12:02:00.000Z', score: 8, elapsedMs: -1 });
    const series = scoreSeries([valid, zero, negative]);
    expect(series).toHaveLength(1);
    expect(series[0]?.points.map((point) => point.score)).toEqual([12]);
    expect(series[0]?.points.every((point) => Number.isFinite(point.score))).toBe(true);
  });

  it('ranks operation types by average time, slowest first', () => {
    const sessions = [
      session({
        id: 'times',
        questions: [
          { problem: '1 + 1', operation: 'add', timeMs: 1000, answer: 2 },
          { problem: '2 + 2', operation: 'add', timeMs: 500, answer: 4 },
          { problem: '8 ÷ 2', operation: 'div', timeMs: 2000, answer: 4 },
          { problem: '3 × 3', operation: 'mul', timeMs: 1500, answer: 9 },
        ],
      }),
    ];
    const rows = slowestOperations(sessions);
    expect(rows.map((row) => row.operation)).toEqual(['div', 'mul', 'add']);
    expect(rows[0]?.avgMs).toBe(2000);
    expect(rows[2]?.avgMs).toBe(750);
    expect(rows[2]?.count).toBe(2);
    expect(slowestOperations([partialEmpty()])).toEqual([]);
  });

  it('keeps adaptive drills on a separate score series from ordinary runs of the same setup', () => {
    const ordinary = session({ id: 'plain', date: '2026-12-09T12:00:00.000Z', score: 10, elapsedMs: 120_000 });
    const adaptiveSettings = { ...defaultSettings(), adaptive: true };
    const adaptive = session({
      id: 'adaptive',
      date: '2026-12-09T12:10:00.000Z',
      settings: adaptiveSettings,
      score: 8,
      elapsedMs: 120_000,
      questions: [{ problem: '8 × 7', operation: 'mul', timeMs: 1400, answer: 56 }],
    });
    const series = scoreSeries([ordinary, adaptive]);
    expect(series.map((item) => item.label).sort()).toEqual(['Zetamac', 'Zetamac · adaptive']);
    expect(series.find((item) => item.label === 'Zetamac')?.points.map((point) => point.score)).toEqual([10]);
    expect(series.find((item) => item.label === 'Zetamac · adaptive')?.points.map((point) => point.score)).toEqual([8]);
  });
});

describe('history adaptive compatibility', () => {
  it('loads older sessions that have no adaptive flag and treats them as ordinary runs', () => {
    const current = session();
    const legacySettings = {
      mode: current.settings.mode,
      durationSec: current.settings.durationSec,
      standard: current.settings.standard,
      chain: current.settings.chain,
    };
    const raw = JSON.stringify({
      version: 1,
      sessions: [{ ...current, settings: legacySettings }],
    });
    const loaded = parseHistory(raw);
    expect(loaded[0]?.settings.adaptive).toBe(false);
    expect(loaded[0]?.settings.countInHistory).toBe(true);
    expect(loaded[0]?.questions).toEqual(current.questions);
    expect(scoreSeries(loaded)[0]?.label).toBe('Zetamac');
  });
});

describe('count in History save', () => {
  it('skips appending a session when counting is off', () => {
    const existing = [session({ id: 'kept' })];
    const next = session({ id: 'practice' });
    expect(countedHistory(existing, next, true)).toEqual([...existing, next]);
    expect(countedHistory(existing, next, false)).toEqual(existing);
  });
});

describe('2-minute score chunks', () => {
  it('keeps sessions of 2 minutes or less as one scaled point', () => {
    const twoMin = session({
      id: 'two',
      score: 54,
      elapsedMs: 120_000,
      questions: pacedQuestions(54, 120_000 / 54),
    });
    const short = session({
      id: 'short',
      date: '2026-12-09T12:01:00.000Z',
      settings: { ...defaultSettings(), durationSec: 30 },
      durationSec: 30,
      elapsedMs: 30_000,
      questions: pacedQuestions(20, 1_500),
    });
    expect(twoMinuteChunks(twoMin)).toEqual([
      { startMs: 0, endMs: 120_000, durationMs: 120_000, score: 54 },
    ]);
    const series = scoreSeries([twoMin, short]);
    expect(series[0]?.points.map((point) => point.score)).toEqual([54, 80]);
    expect(series[0]?.points.map((point) => point.title)).toEqual(['54 / 2 min', '80 / 2 min']);
  });

  it('splits a 5-minute session into three 2-minute windows', () => {
    const long = session({
      id: 'five',
      date: '2026-12-09T12:05:00.000Z',
      settings: { ...defaultSettings(), durationSec: 300 },
      durationSec: 300,
      elapsedMs: 300_000,
      questions: pacedQuestions(150, 2_000),
    });
    expect(twoMinuteChunks(long).map((chunk) => [chunk.startMs, chunk.endMs, chunk.score])).toEqual([
      [0, 120_000, 60],
      [120_000, 240_000, 60],
      [240_000, 300_000, 30],
    ]);
    const points = scoreSeries([long])[0]?.points ?? [];
    expect(points.map((point) => point.score)).toEqual([60, 60, 60]);
    expect(points.map((point) => point.title)).toEqual([
      '0:00–2:00 · 60 / 2 min',
      '2:00–4:00 · 60 / 2 min',
      '4:00–5:00 · 60 / 2 min',
    ]);
    expect(points.map((point) => point.t)).toEqual([
      Date.parse('2026-12-09T12:02:00.000Z'),
      Date.parse('2026-12-09T12:04:00.000Z'),
      Date.parse('2026-12-09T12:05:00.000Z'),
    ]);
  });

  it('splits a long unlimited session and scales a meaningful remainder', () => {
    const open = session({
      id: 'open',
      date: '2026-12-09T12:03:20.000Z',
      settings: { ...defaultSettings(), durationSec: null },
      durationSec: null,
      elapsedMs: 200_000,
      questions: pacedQuestions(80, 2_500),
    });
    const chunks = twoMinuteChunks(open);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toMatchObject({ startMs: 0, endMs: 120_000, score: 48 });
    expect(chunks[1]).toMatchObject({ startMs: 120_000, endMs: 200_000, score: 32 });
    const points = scoreSeries([open])[0]?.points ?? [];
    expect(points.map((point) => point.score)).toEqual([48, 48]);
    expect(points[1]?.title).toBe('2:00–3:20 · 48 / 2 min');
  });

  it('merges a tiny trailing remainder into the previous chunk', () => {
    const tail = session({
      id: 'tail',
      date: '2026-12-09T12:02:08.000Z',
      settings: { ...defaultSettings(), durationSec: null },
      durationSec: null,
      elapsedMs: 128_000,
      questions: [...pacedQuestions(60, 2_000), { problem: '99 + 1', operation: 'add', timeMs: 8_000, answer: 100 }],
    });
    const chunks = twoMinuteChunks(tail);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({ startMs: 0, endMs: 128_000, score: 61 });
    const point = scoreSeries([tail])[0]?.points[0];
    expect(point?.title).toBe('0:00–2:08 · 57.2 / 2 min');
    expect(point?.score).toBeCloseTo(61 * (120_000 / 128_000), 10);
  });

  it('skips empty or zero-elapsed sessions and plots 0 for a timed drill with no answers', () => {
    expect(twoMinuteChunks({ elapsedMs: 0, questions: [] })).toEqual([]);
    expect(scoreSeries([session({ id: 'zero', score: 0, elapsedMs: 0, questions: [] })])).toEqual([]);
    const blank = session({
      id: 'blank',
      date: '2026-12-09T12:05:00.000Z',
      settings: { ...defaultSettings(), durationSec: 300 },
      durationSec: 300,
      score: 0,
      elapsedMs: 300_000,
      questions: [],
    });
    expect(twoMinuteChunks(blank).map((chunk) => chunk.score)).toEqual([0, 0, 0]);
    expect(scoreSeries([blank])[0]?.points.map((point) => point.score)).toEqual([0, 0, 0]);
  });
});

function partialEmpty(): SessionRecord {
  return session({ id: 'empty', score: 0, questions: [], completed: true });
}

function pacedQuestions(count: number, eachMs: number): SessionRecord['questions'] {
  return Array.from({ length: count }, (_, index) => ({
    problem: `${index} + 1`,
    operation: 'add' as const,
    timeMs: eachMs,
    answer: index + 1,
  }));
}
