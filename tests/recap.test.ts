import { describe, expect, it } from 'vitest';
import { drillRecap, formatPaceValue, formatTwoMinuteAverage, twoMinuteAverage } from '../src/recap';
import type { QuestionRecord } from '../src/types';

function question(partial: Partial<QuestionRecord> & Pick<QuestionRecord, 'problem' | 'timeMs'>): QuestionRecord {
  return {
    operation: partial.operation ?? 'add',
    answer: partial.answer ?? 0,
    problem: partial.problem,
    timeMs: partial.timeMs,
  };
}

describe('drillRecap', () => {
  it('counts each operation and averages its times', () => {
    const recap = drillRecap([
      question({ problem: '1 + 1', operation: 'add', timeMs: 1000, answer: 2 }),
      question({ problem: '2 + 2', operation: 'add', timeMs: 500, answer: 4 }),
      question({ problem: '3 × 3', operation: 'mul', timeMs: 1500, answer: 9 }),
      question({ problem: '8 ÷ 2', operation: 'div', timeMs: 2000, answer: 4 }),
      question({ problem: '9 − 4', operation: 'sub', timeMs: 800, answer: 5 }),
      question({ problem: '2 + 3 × 4', operation: 'chain', timeMs: 1200, answer: 14 }),
    ]);

    expect(recap.score).toBe(6);
    expect(recap.averageMs).toBe((1000 + 500 + 1500 + 2000 + 800 + 1200) / 6);
    expect(recap.operations).toEqual([
      { operation: 'add', mark: '+', count: 2, avgMs: 750 },
      { operation: 'sub', mark: '−', count: 1, avgMs: 800 },
      { operation: 'mul', mark: '×', count: 1, avgMs: 1500 },
      { operation: 'div', mark: '÷', count: 1, avgMs: 2000 },
      { operation: 'chain', mark: 'Chain', count: 1, avgMs: 1200 },
    ]);
  });

  it('omits operations that were not asked', () => {
    const recap = drillRecap([
      question({ problem: '4 + 4', operation: 'add', timeMs: 400, answer: 8 }),
      question({ problem: '5 + 1', operation: 'add', timeMs: 600, answer: 6 }),
    ]);
    expect(recap.operations.map((item) => item.operation)).toEqual(['add']);
  });

  it('lists the slowest answers first and keeps the list short', () => {
    const questions = [100, 900, 300, 700, 200, 800, 400].map((timeMs, index) =>
      question({ problem: `p${index}`, operation: 'add', timeMs, answer: index }),
    );
    const recap = drillRecap(questions);
    expect(recap.slowest.map((item) => item.timeMs)).toEqual([900, 800, 700, 400, 300]);
    expect(recap.slowest).toHaveLength(5);
    expect(recap.slowest[0]).toEqual({ problem: 'p1', answer: 1, timeMs: 900 });
  });

  it('returns every answer when the drill was shorter than five problems', () => {
    const questions = [
      question({ problem: '1 + 2', timeMs: 300, answer: 3 }),
      question({ problem: '9 − 4', operation: 'sub', timeMs: 100, answer: 5 }),
    ];
    const recap = drillRecap(questions);
    expect(recap.slowest.map((item) => item.problem)).toEqual(['1 + 2', '9 − 4']);
  });

  it('breaks time ties by the order the problems were asked', () => {
    const recap = drillRecap([
      question({ problem: 'first', timeMs: 500, answer: 1 }),
      question({ problem: 'second', timeMs: 500, answer: 2 }),
      question({ problem: 'third', timeMs: 100, answer: 3 }),
    ]);
    expect(recap.slowest.map((item) => item.problem)).toEqual(['first', 'second', 'third']);
  });

  it('summarizes an empty or early-stopped drill from whatever was recorded', () => {
    expect(drillRecap([])).toEqual({ score: 0, averageMs: 0, operations: [], slowest: [] });
    const partial = [question({ problem: '6 × 7', operation: 'mul', timeMs: 900, answer: 42 })];
    expect(drillRecap(partial)).toEqual(drillRecap([...partial]));
    expect(drillRecap(partial).score).toBe(1);
  });

  it('does not reorder the recorded answers', () => {
    const questions = [
      question({ problem: 'slow', timeMs: 900, answer: 1 }),
      question({ problem: 'fast', timeMs: 100, answer: 2 }),
    ];
    const snapshot = questions.map((item) => ({ ...item }));
    drillRecap(questions);
    expect(questions).toEqual(snapshot);
  });
});

describe('twoMinuteAverage', () => {
  it('matches the session score on a completed 2-minute drill', () => {
    expect(twoMinuteAverage(54, 120_000)).toBe(54);
    expect(formatTwoMinuteAverage(54, 120_000)).toBe('54 / 2 min');
  });

  it('scales shorter and longer drills to a 2-minute pace', () => {
    expect(twoMinuteAverage(20, 30_000)).toBe(80);
    expect(twoMinuteAverage(27, 60_000)).toBe(54);
    expect(twoMinuteAverage(90, 180_000)).toBe(60);
    expect(twoMinuteAverage(150, 300_000)).toBe(60);
    expect(twoMinuteAverage(300, 600_000)).toBe(60);
    expect(formatTwoMinuteAverage(20, 30_000)).toBe('80 / 2 min');
    expect(formatTwoMinuteAverage(90, 180_000)).toBe('60 / 2 min');
  });

  it('uses elapsed time for unlimited and Esc-stopped drills', () => {
    expect(twoMinuteAverage(80, 200_000)).toBe(48);
    expect(twoMinuteAverage(20, 45_000)).toBeCloseTo(53.333, 3);
    expect(formatTwoMinuteAverage(80, 200_000)).toBe('48 / 2 min');
    expect(formatTwoMinuteAverage(20, 45_000)).toBe('53.3 / 2 min');
  });

  it('prefers elapsed milliseconds over whole seconds', () => {
    expect(twoMinuteAverage(10, 30_500)).toBeCloseTo(10 * (120_000 / 30_500), 10);
    expect(twoMinuteAverage(10, 30_500)).not.toBe(twoMinuteAverage(10, 30_000));
  });

  it('returns 0 for a scoreless drill and omits the figure when no time elapsed', () => {
    expect(twoMinuteAverage(0, 120_000)).toBe(0);
    expect(formatTwoMinuteAverage(0, 45_000)).toBe('0 / 2 min');
    expect(twoMinuteAverage(12, 0)).toBeNull();
    expect(twoMinuteAverage(0, 0)).toBeNull();
    expect(twoMinuteAverage(12, -1)).toBeNull();
    expect(formatTwoMinuteAverage(12, 0)).toBeNull();
    expect(formatTwoMinuteAverage(0, 0)).toBeNull();
  });

  it('formats pace values without floating-point tails', () => {
    expect(formatPaceValue(54)).toBe('54');
    expect(formatPaceValue(0)).toBe('0');
    expect(formatPaceValue(0.5)).toBe('0.5');
    expect(formatPaceValue(20 * (120_000 / 45_000))).toBe('53.3');
  });
});
