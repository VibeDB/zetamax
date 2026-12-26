import { describe, expect, it } from 'vitest';
import { drillEnding, escapeAction, nearestDuration } from '../src/duration';
import { scoreSeries, sessionScoreText } from '../src/history';
import { defaultSettings, loadSettings } from '../src/settings';
import type { SessionRecord, Settings } from '../src/types';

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

describe('nearestDuration', () => {
  it('keeps an exact option and uses 120 s as the default', () => {
    expect(nearestDuration(120)).toBe(120);
    expect(nearestDuration(30)).toBe(30);
    expect(nearestDuration(600)).toBe(600);
    expect(nearestDuration(Number.NaN)).toBe(120);
    expect(nearestDuration(Number.POSITIVE_INFINITY)).toBe(120);
  });

  it('picks the nearest option, 120 s on a tie, otherwise the shorter one', () => {
    expect(nearestDuration(40)).toBe(30);
    expect(nearestDuration(50)).toBe(60);
    expect(nearestDuration(90)).toBe(120);
    expect(nearestDuration(150)).toBe(120);
    expect(nearestDuration(240)).toBe(180);
    expect(nearestDuration(10)).toBe(30);
    expect(nearestDuration(10000)).toBe(600);
  });
});

describe('saved duration migration', () => {
  it('snaps a stored free-typed duration and keeps unlimited', () => {
    const saved = { ...defaultSettings(), durationSec: 90 };
    const store = memory({ 'zetamax.settings.v1': JSON.stringify(saved) });
    expect(loadSettings(store).durationSec).toBe(120);

    const unlimited = { ...defaultSettings(), durationSec: null };
    const open = memory({ 'zetamax.settings.v1': JSON.stringify(unlimited) });
    expect(loadSettings(open).durationSec).toBeNull();

    const exact = { ...defaultSettings(), durationSec: 300 };
    const kept = memory({ 'zetamax.settings.v1': JSON.stringify(exact) });
    expect(loadSettings(kept).durationSec).toBe(300);
  });
});

describe('ending a drill', () => {
  it('saves an Esc in a timed drill as partial and an Esc in unlimited as a normal finish', () => {
    expect(drillEnding('escape', 120)).toEqual({ completed: false });
    expect(drillEnding('escape', 30)).toEqual({ completed: false });
    expect(drillEnding('escape', null)).toEqual({ completed: true });
    expect(drillEnding('time', 120)).toEqual({ completed: true });
  });

  it('does not let a held Esc dismiss the end screen it just opened', () => {
    expect(escapeAction('play', false)).toBe('finish');
    expect(escapeAction('play', true)).toBe('ignore');
    expect(escapeAction('end', false)).toBe('leave');
    expect(escapeAction('end', true)).toBe('ignore');
    expect(escapeAction('settings', false)).toBe('ignore');
  });
});

describe('unlimited history', () => {
  it('plots unlimited sessions on the same 2-minute pace series and labels them with elapsed time', () => {
    const timed = session({ id: 'timed', durationSec: 120 });
    const unlimited = session({
      id: 'open',
      durationSec: null,
      elapsedMs: 200000,
      completed: true,
    });
    const series = scoreSeries([timed, unlimited]);
    expect(series).toHaveLength(1);
    expect(series[0]?.label).toBe('Zetamac');
    expect(series[0]?.points.map((point) => point.score)).toEqual([1, 1, 0]);
    expect(series[0]?.points.map((point) => point.title)).toEqual([
      '0:00–2:00 · 1 / 2 min',
      '1 / 2 min',
      '2:00–3:20 · 0 / 2 min',
    ]);
    expect(sessionScoreText(unlimited)).toBe('1 · 3:20 (0.6 / 2 min)');
    expect(sessionScoreText(timed)).toBe('1');
  });
});

function session(patch: { id: string; durationSec?: number | null; elapsedMs?: number; completed?: boolean; score?: number }): SessionRecord {
  const settings: Settings = { ...defaultSettings(), durationSec: patch.durationSec === undefined ? 120 : patch.durationSec };
  const questions = [{ problem: '2 + 2', operation: 'add' as const, timeMs: 800, answer: 4 }];
  return {
    id: patch.id,
    date: '2026-12-09T12:00:00.000Z',
    mode: 'standard',
    settings,
    score: patch.score ?? questions.length,
    durationSec: settings.durationSec,
    elapsedMs: patch.elapsedMs ?? 120000,
    completed: patch.completed ?? true,
    questions,
  };
}
