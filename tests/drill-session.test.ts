import { describe, expect, it } from 'vitest';
import { sessionRecordFromLive } from '../src/drill-session';
import type { Live } from '../src/drill-session';
import { defaultSettings } from '../src/settings';

describe('sessionRecordFromLive', () => {
  it('copies the live questions and records a partial finish', () => {
    const live = liveDrill();
    const record = sessionRecordFromLive(live, false, 1500, 'id-1', '2026-01-01T00:00:00.000Z');
    expect(record).toEqual({
      id: 'id-1',
      date: '2026-01-01T00:00:00.000Z',
      mode: 'standard',
      settings: live.settings,
      score: 1,
      durationSec: 120,
      elapsedMs: 1500,
      completed: false,
      questions: [{ problem: '2 + 2', operation: 'add', timeMs: 400, answer: 4 }],
    });
    expect(record.questions[0]).not.toBe(live.questions[0]);
  });
});

function liveDrill(): Live {
  const settings = defaultSettings();
  return {
    settings,
    startedAt: 0,
    endsAt: 120_000,
    distracted: false,
    questions: [{ problem: '2 + 2', operation: 'add', timeMs: 400, answer: 4 }],
    adaptiveQuestions: [],
    current: { prompt: '3 + 3', answer: 6, operation: 'add', shownAt: 400 },
  };
}
