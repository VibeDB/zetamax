import { describe, expect, it } from 'vitest';
import {
  loadHistory,
  mergeHistory,
  parseHistory,
  saveHistory,
  scoreSeries,
  serializeHistory,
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
  it('charts completed scores separately per settings combination', () => {
    const short: Settings = { ...defaultSettings(), durationSec: 30 };
    const full = session({ id: 'full', date: '2026-12-09T12:00:00.000Z', score: 10 });
    const later = session({
      id: 'later',
      date: '2026-12-09T12:10:00.000Z',
      questions: [{ problem: '3 + 3', operation: 'add', timeMs: 400, answer: 6 }],
    });
    const other = session({
      id: 'other',
      date: '2026-12-09T12:20:00.000Z',
      settings: short,
      durationSec: 30,
      mode: 'standard',
      questions: [{ problem: '4 + 1', operation: 'add', timeMs: 300, answer: 5 }],
    });
    const partial = session({
      id: 'partial',
      date: '2026-12-09T12:30:00.000Z',
      completed: false,
      elapsedMs: 4000,
      questions: [{ problem: '5 + 5', operation: 'add', timeMs: 200, answer: 10 }],
    });

    const series = scoreSeries([later, partial, other, full]);
    expect(series).toHaveLength(2);
    const classic = series.find((item) => item.label === 'Zetamac');
    expect(classic?.points.map((point) => point.score)).toEqual([10, 1]);
    const custom = series.find((item) => item.label !== 'Zetamac');
    expect(custom?.points.map((point) => point.score)).toEqual([1]);
    expect(series.reduce((count, item) => count + item.points.length, 0)).toBe(3);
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
});

function partialEmpty(): SessionRecord {
  return session({ id: 'empty', score: 0, questions: [], completed: true });
}
