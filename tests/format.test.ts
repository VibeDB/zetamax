import { describe, expect, it } from 'vitest';
import { formatClock, formatDuration, formatSeconds, formatWhen } from '../src/format';

describe('formatClock', () => {
  it('rounds remaining time up to the next second and pads seconds', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(1)).toBe('0:01');
    expect(formatClock(1000)).toBe('0:01');
    expect(formatClock(1001)).toBe('0:02');
    expect(formatClock(61_000)).toBe('1:01');
    expect(formatClock(-50)).toBe('0:00');
  });
});

describe('formatDuration', () => {
  it('writes seconds, whole minutes, and mixed lengths', () => {
    expect(formatDuration(30)).toBe('30s');
    expect(formatDuration(60)).toBe('1:00');
    expect(formatDuration(90)).toBe('1:30');
    expect(formatDuration(600)).toBe('10:00');
  });
});

describe('formatSeconds', () => {
  it('uses two decimals under 10 seconds and one decimal after that', () => {
    expect(formatSeconds(800)).toBe('0.80 s');
    expect(formatSeconds(9990)).toBe('9.99 s');
    expect(formatSeconds(10_000)).toBe('10.0 s');
    expect(formatSeconds(12_340)).toBe('12.3 s');
  });
});

describe('formatWhen', () => {
  it('returns the original text when the date cannot be parsed', () => {
    expect(formatWhen('not-a-date')).toBe('not-a-date');
  });

  it('formats a valid ISO timestamp', () => {
    const text = formatWhen('2026-12-09T12:00:00.000Z');
    expect(text).not.toBe('2026-12-09T12:00:00.000Z');
    expect(text.length).toBeGreaterThan(0);
  });
});
