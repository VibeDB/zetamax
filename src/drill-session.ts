import { buildProfile, generateDrillProblem, recentProblems } from './adaptive';
import type { WeightProfile } from './adaptive';
import { drillEnding } from './duration';
import { countedHistory, saveHistory } from './history';
import { cloneSettings, countInHistoryEnabled, settingsError } from './settings';
import type { QuestionRecord, SessionRecord, Settings } from './types';

export interface LiveProblem {
  prompt: string;
  answer: number;
  operation: QuestionRecord['operation'];
  shownAt: number;
}

export interface Live {
  settings: Settings;
  startedAt: number;
  endsAt: number;
  questions: QuestionRecord[];
  adaptiveQuestions: QuestionRecord[];
  current: LiveProblem;
  distracted: boolean;
}

export interface SessionStore {
  sessions: SessionRecord[];
}

export interface DrillSessionUi {
  showPlay(): void;
  showSettings(): void;
  showEnd(): void;
  renderLive(live: Live): void;
  renderTimer(live: Live): void;
  renderEnd(session: SessionRecord): void;
  setScore(score: number): void;
  setFormError(message: string): void;
}

export interface DrillSessionVoice {
  stop(): void;
  setTarget(answer: number): void;
}

export interface DrillSessionDeps {
  store: SessionStore;
  storage: Pick<Storage, 'setItem'>;
  ui: DrillSessionUi;
  voice: DrillSessionVoice;
}

export interface DrillSession {
  current(): Live | null;
  begin(settings: Settings): void;
  restart(settings: Settings, playing: boolean): void;
  finish(reason: 'time' | 'escape'): void;
  tick(): void;
  accept(answer: number): void;
  archiveOnHide(): void;
  markDistracted(): void;
}

const PROBLEM_ERROR = 'These settings cannot make a fair problem. Widen the ranges or enable another operation.';

const EMPTY_PROFILE: WeightProfile = {
  standardObservations: 0,
  chainObservations: 0,
  exact: new Map(),
  patterns: new Map(),
};

export function sessionRecordFromLive(
  session: Live,
  completed: boolean,
  elapsedMs: number,
  id: string,
  date: string,
): SessionRecord {
  return {
    id,
    date,
    mode: session.settings.mode,
    settings: session.settings,
    score: session.questions.length,
    durationSec: session.settings.durationSec,
    elapsedMs,
    completed,
    questions: session.questions.map((question) => ({ ...question })),
  };
}

export function createDrillSession(deps: DrillSessionDeps): DrillSession {
  const { store, storage, ui, voice } = deps;
  let live: Live | null = null;
  let timerId = 0;

  function stopTimer(): void {
    window.clearInterval(timerId);
    timerId = 0;
  }

  function archive(session: Live, completed: boolean): SessionRecord {
    const record = sessionRecordFromLive(
      session,
      completed,
      Math.max(0, Math.round(performance.now() - session.startedAt)),
      crypto.randomUUID(),
      new Date().toISOString(),
    );
    const count = countInHistoryEnabled(session.settings);
    store.sessions = countedHistory(store.sessions, record, count);
    if (count) {
      try {
        saveHistory(storage, store.sessions);
      } catch {
        // The run stays available until the page is closed.
      }
    }
    return record;
  }

  let cachedSessions: SessionRecord[] | null = null;
  let cachedLive: QuestionRecord[] | null = null;
  let cachedLiveCount = -1;
  let cachedProfile: ReturnType<typeof buildProfile> | null = null;

  function currentProfile(): ReturnType<typeof buildProfile> {
    const liveQuestions = live?.adaptiveQuestions ?? [];
    if (
      cachedProfile &&
      cachedSessions === store.sessions &&
      cachedLive === liveQuestions &&
      cachedLiveCount === liveQuestions.length
    ) {
      return cachedProfile;
    }
    cachedSessions = store.sessions;
    cachedLive = liveQuestions;
    cachedLiveCount = liveQuestions.length;
    cachedProfile = buildProfile(store.sessions, liveQuestions);
    return cachedProfile;
  }

  function makeProblem(current: Settings): { prompt: string; answer: number; operation: QuestionRecord['operation'] } {
    const liveQuestions = live?.questions ?? [];
    const profile = current.adaptive ? currentProfile() : EMPTY_PROFILE;
    const recent = recentProblems(liveQuestions.map((question) => question.problem));
    return generateDrillProblem(current, Math.random, profile, recent);
  }

  function renderLive(): void {
    if (!live) return;
    live.distracted = false;
    ui.renderLive(live);
  }

  function begin(current: Settings): void {
    const snapshot = cloneSettings(current);
    const first = makeProblem(snapshot);
    const now = performance.now();
    stopTimer();
    live = {
      settings: snapshot,
      startedAt: now,
      endsAt: snapshot.durationSec === null ? Number.POSITIVE_INFINITY : now + snapshot.durationSec * 1000,
      questions: [],
      adaptiveQuestions: [],
      distracted: false,
      current: {
        prompt: first.prompt,
        answer: first.answer,
        operation: first.operation,
        shownAt: now,
      },
    };
    ui.showPlay();
    renderLive();
    timerId = window.setInterval(tick, 100);
    tick();
  }

  function finish(reason: 'time' | 'escape'): void {
    if (!live) return;
    const session = live;
    live = null;
    stopTimer();
    const { completed } = drillEnding(reason, session.settings.durationSec);
    const saved = archive(session, completed);
    ui.renderEnd(saved);
    ui.showEnd();
  }

  function advance(): void {
    if (!live) return;
    try {
      const next = makeProblem(live.settings);
      live.current = {
        prompt: next.prompt,
        answer: next.answer,
        operation: next.operation,
        shownAt: performance.now(),
      };
      renderLive();
      voice.setTarget(live.current.answer);
    } catch {
      finish('escape');
    }
  }

  function tick(): void {
    if (!live) return;
    ui.renderTimer(live);
    if (live.settings.durationSec !== null && performance.now() >= live.endsAt) finish('time');
  }

  return {
    current: () => live,
    begin,
    restart(settings: Settings, playing: boolean): void {
      if (playing && live && live.questions.length > 0) {
        archive(live, false);
      }
      voice.stop();
      stopTimer();
      live = null;
      const error = settingsError(settings);
      if (error) {
        ui.setFormError(error);
        ui.showSettings();
        return;
      }
      try {
        begin(settings);
      } catch {
        ui.setFormError(PROBLEM_ERROR);
        ui.showSettings();
      }
    },
    finish,
    tick,
    accept(answer: number): void {
      if (!live || live.current.answer !== answer) return;
      const record = {
        problem: live.current.prompt,
        operation: live.current.operation,
        timeMs: Math.max(0, Math.round(performance.now() - live.current.shownAt)),
        answer: live.current.answer,
      };
      live.questions.push(record);
      if (!live.distracted) live.adaptiveQuestions.push(record);
      ui.setScore(live.questions.length);
      if (live.settings.durationSec !== null && performance.now() >= live.endsAt) {
        finish('time');
        return;
      }
      advance();
    },
    archiveOnHide(): void {
      if (live && live.questions.length > 0) {
        archive(live, false);
        live = null;
        stopTimer();
      }
    },
    markDistracted(): void {
      if (!live) return;
      if (document.visibilityState === 'hidden' || !document.hasFocus()) live.distracted = true;
    },
  };
}
