import { describe, expect, it } from 'vitest';
import {
  loadHistory,
  mergeHistory,
  parseHistory,
  saveHistory,
  scoreSeries,
  serializeHistory,
  sessionScoreText,
  sessionSignature,
  slowestOperations,
} from '../src/history';
import { defaultSettings } from '../src/settings';
import type { SessionRecord, Settings } from '../src/types';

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

function memory(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => data.delete(key),
    setItem: (key, value) => data.set(key, value),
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
      score: 150,
      elapsedMs: 300_000,
    });
    const unlimited = session({
      id: 'open',
      date: '2026-12-09T12:03:00.000Z',
      settings: { ...defaultSettings(), durationSec: null },
      durationSec: null,
      score: 80,
      elapsedMs: 200_000,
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
    expect(series[0]?.points.map((point) => point.score)).toEqual([54, 80, 54, 60, 48, 20 * (120_000 / 45_000)]);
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
    expect(loaded[0]?.questions).toEqual(current.questions);
    expect(scoreSeries(loaded)[0]?.label).toBe('Zetamac');
  });
});

function partialEmpty(): SessionRecord {
  return session({ id: 'empty', score: 0, questions: [], completed: true });
}
