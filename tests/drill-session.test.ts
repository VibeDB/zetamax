/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDrillSession, sessionRecordFromLive } from '../src/drill-session';
import type { DrillSessionUi, Live } from '../src/drill-session';
import { loadHistory } from '../src/history';
import { defaultSettings } from '../src/settings';
import { memory } from './memory';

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

describe('drill archive and Count in History', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('saves a finished drill and skips the write when counting is off', () => {
    const counted = startSession(true);
    counted.drill.accept(counted.drill.current()!.current.answer);
    counted.drill.finish('escape');
    expect(counted.store.sessions).toHaveLength(1);
    expect(loadHistory(counted.storage)).toHaveLength(1);
    expect(counted.store.sessions[0]?.completed).toBe(false);
    expect(counted.ended).toEqual({ score: 1 });

    const skipped = startSession(false);
    skipped.drill.accept(skipped.drill.current()!.current.answer);
    skipped.drill.finish('escape');
    expect(skipped.store.sessions).toHaveLength(0);
    expect(loadHistory(skipped.storage)).toHaveLength(0);
    expect(skipped.ended?.score).toBe(1);
  });

  it('archives a partial drill on hide and ignores a second hide', () => {
    const run = startSession(true);
    run.drill.accept(run.drill.current()!.current.answer);
    run.drill.archiveOnHide();
    expect(loadHistory(run.storage)).toHaveLength(1);
    expect(loadHistory(run.storage)[0]?.completed).toBe(false);
    run.drill.archiveOnHide();
    expect(loadHistory(run.storage)).toHaveLength(1);
  });

  it('does not archive an unanswered drill on hide or restart', () => {
    const run = startSession(true);
    run.drill.archiveOnHide();
    expect(loadHistory(run.storage)).toHaveLength(0);

    const restarted = startSession(true);
    restarted.drill.restart(restarted.settings, true);
    expect(loadHistory(restarted.storage)).toHaveLength(0);
    expect(restarted.drill.current()).not.toBeNull();
  });

  it('archives answered work before a restart', () => {
    const run = startSession(true);
    run.drill.accept(run.drill.current()!.current.answer);
    run.drill.restart(run.settings, true);
    expect(loadHistory(run.storage)).toHaveLength(1);
    expect(loadHistory(run.storage)[0]?.score).toBe(1);
    expect(run.drill.current()?.questions).toEqual([]);
  });
});

function startSession(countInHistory: boolean) {
  const settings = { ...defaultSettings(), countInHistory, durationSec: 120 };
  const store = { sessions: [] as ReturnType<typeof loadHistory> };
  const storage = memory();
  const ended: { score: number | null } = { score: null };
  const ui: DrillSessionUi = {
    showPlay() {},
    showSettings() {},
    showEnd() {},
    renderLive() {},
    renderTimer() {},
    renderEnd(session) {
      ended.score = session.score;
    },
    setScore() {},
    setFormError() {},
  };
  const drill = createDrillSession({
    store,
    storage,
    ui,
    voice: { stop() {}, setTarget() {} },
  });
  drill.begin(settings);
  return {
    drill,
    store,
    storage,
    settings,
    get ended() {
      return ended.score === null ? null : { score: ended.score };
    },
  };
}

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
