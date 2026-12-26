import { describe, expect, it } from 'vitest';
import { averageText, rankOperationValue } from '../src/history-view';
import type { SessionRecord } from '../src/types';
import { defaultSettings } from '../src/settings';

describe('rankOperationValue', () => {
  it('accepts the known operations and falls back to all', () => {
    expect(rankOperationValue('mul')).toBe('mul');
    expect(rankOperationValue('chain')).toBe('chain');
    expect(rankOperationValue('all')).toBe('all');
    expect(rankOperationValue('other')).toBe('all');
  });
});

describe('averageText', () => {
  it('shows an em dash when a session has no answers', () => {
    expect(averageText(session([]))).toBe('—');
  });

  it('formats the mean answer time', () => {
    expect(averageText(session([1000, 3000]))).toBe('2.00 s');
  });
});

function session(times: number[]): SessionRecord {
  return {
    id: 's',
    date: '2026-01-01T00:00:00.000Z',
    mode: 'standard',
    settings: defaultSettings(),
    score: times.length,
    durationSec: 120,
    elapsedMs: 120_000,
    completed: true,
    questions: times.map((timeMs, index) => ({
      problem: `${index} + 1`,
      operation: 'add',
      timeMs,
      answer: index + 1,
    })),
  };
}
