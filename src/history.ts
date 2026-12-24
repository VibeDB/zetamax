import { formatClock } from './format';
import { formatTwoMinuteAverage, twoMinuteAverage } from './recap';
import { adaptiveEnabled, combinationLabel, drillSettingsJson, isSettings, stableSettingsJson } from './settings';
import type { QuestionRecord, SessionRecord } from './types';
import { OP_LABEL } from './types';

export const HISTORY_KEY = 'zetamax.history.v1';

const QUESTION_OPS = new Set(['add', 'sub', 'mul', 'div', 'chain']);

export function serializeHistory(sessions: SessionRecord[]): string {
  return JSON.stringify({ version: 1, sessions }, null, 2);
}

export function parseHistory(json: string): SessionRecord[] {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  let raw: unknown;
  if (Array.isArray(data)) {
    raw = data;
  } else if (isRecord(data)) {
    if ('version' in data && data.version !== 1) {
      throw new Error('Unsupported history file version.');
    }
    raw = data.sessions;
  } else {
    throw new Error('Expected a history file.');
  }
  if (!Array.isArray(raw)) {
    throw new Error('Expected a history file.');
  }
  return raw.map(parseSession);
}

export function mergeHistory(existing: SessionRecord[], incoming: SessionRecord[]): SessionRecord[] {
  const ids = new Set<string>();
  const signatures = new Set<string>();
  const merged: SessionRecord[] = [];
  for (const session of [...existing, ...incoming]) {
    const signature = sessionSignature(session);
    if (ids.has(session.id) || signatures.has(signature)) continue;
    ids.add(session.id);
    signatures.add(signature);
    merged.push(session);
  }
  return merged;
}

export function sessionSignature(session: SessionRecord): string {
  const questions = session.questions
    .map((question) => `${question.problem}\t${question.operation}\t${question.timeMs}\t${question.answer}`)
    .join('\n');
  return [
    session.date,
    session.mode,
    session.score,
    session.durationSec,
    session.elapsedMs,
    session.completed ? 1 : 0,
    stableSettingsJson(session.settings),
    questions,
  ].join('|');
}

export function loadHistory(storage: Pick<Storage, 'getItem'>): SessionRecord[] {
  const raw = storage.getItem(HISTORY_KEY);
  if (!raw) return [];
  try {
    return parseHistory(raw);
  } catch {
    return [];
  }
}

export function saveHistory(storage: Pick<Storage, 'setItem'>, sessions: SessionRecord[]): void {
  storage.setItem(HISTORY_KEY, serializeHistory(sessions));
}

export interface ScorePoint {
  t: number;
  score: number;
  title: string;
}

export interface ScoreSeries {
  key: string;
  label: string;
  points: ScorePoint[];
}

export function scoreSeries(sessions: SessionRecord[]): ScoreSeries[] {
  const groups = new Map<string, ScoreSeries>();
  const ordered = sessions.slice().sort((a, b) => a.date.localeCompare(b.date));
  for (const session of ordered) {
    const pace = twoMinuteAverage(session.score, session.elapsedMs);
    const title = formatTwoMinuteAverage(session.score, session.elapsedMs);
    if (pace === null || title === null) continue;
    const key = drillSettingsJson(session.settings);
    let series = groups.get(key);
    if (!series) {
      series = { key, label: combinationLabel(session.settings, false), points: [] };
      groups.set(key, series);
    }
    const t = Date.parse(session.date);
    series.points.push({ t: Number.isNaN(t) ? 0 : t, score: pace, title });
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label));
}

export interface OperationAverage {
  operation: QuestionRecord['operation'];
  label: string;
  avgMs: number;
  count: number;
}

export function slowestOperations(sessions: SessionRecord[]): OperationAverage[] {
  const buckets = new Map<QuestionRecord['operation'], { sum: number; count: number }>();
  for (const session of sessions) {
    for (const question of session.questions) {
      const bucket = buckets.get(question.operation) ?? { sum: 0, count: 0 };
      bucket.sum += question.timeMs;
      bucket.count += 1;
      buckets.set(question.operation, bucket);
    }
  }
  const rows: OperationAverage[] = [...buckets.entries()].map(([operation, bucket]) => ({
    operation,
    label: OP_LABEL[operation],
    avgMs: bucket.sum / bucket.count,
    count: bucket.count,
  }));
  rows.sort((a, b) => b.avgMs - a.avgMs || a.label.localeCompare(b.label));
  return rows;
}

export function sessionScoreText(session: Pick<SessionRecord, 'score' | 'completed' | 'elapsedMs' | 'settings'>): string {
  const raw =
    session.settings.durationSec === null
      ? `${session.score} · ${formatClock(session.elapsedMs)}${session.completed ? '' : ' partial'}`
      : session.completed
        ? String(session.score)
        : `${session.score} partial`;
  const pace = formatTwoMinuteAverage(session.score, session.elapsedMs);
  if (pace === null || pace === `${session.score} / 2 min`) return raw;
  return `${raw} (${pace})`;
}

function parseSession(value: unknown): SessionRecord {
  if (!isRecord(value)) throw new Error('Invalid session.');
  if (typeof value.id !== 'string' || value.id.length === 0) throw new Error('Invalid session id.');
  if (typeof value.date !== 'string' || Number.isNaN(Date.parse(value.date))) {
    throw new Error('Invalid session date.');
  }
  if (value.mode !== 'standard' && value.mode !== 'chain') throw new Error('Invalid session mode.');
  if (!isSettings(value.settings) || value.settings.mode !== value.mode) {
    throw new Error('Invalid session settings.');
  }
  const settings = { ...value.settings, adaptive: adaptiveEnabled(value.settings) };
  if (!isWhole(value.score) || value.score < 0) throw new Error('Invalid score.');
  if (!isStoredDuration(value.durationSec)) throw new Error('Invalid duration.');
  if (!isWhole(value.elapsedMs) || value.elapsedMs < 0) throw new Error('Invalid elapsed time.');
  if (typeof value.completed !== 'boolean') throw new Error('Invalid session.');
  if (!Array.isArray(value.questions)) throw new Error('Invalid questions.');
  const questions = value.questions.map(parseQuestion);
  if (questions.length !== value.score) throw new Error('Score does not match the saved problems.');
  return {
    id: value.id,
    date: value.date,
    mode: value.mode,
    settings,
    score: value.score,
    durationSec: value.durationSec,
    elapsedMs: value.elapsedMs,
    completed: value.completed,
    questions,
  };
}

function parseQuestion(value: unknown): QuestionRecord {
  if (!isRecord(value)) throw new Error('Invalid problem record.');
  if (typeof value.problem !== 'string' || value.problem.length === 0) {
    throw new Error('Invalid problem text.');
  }
  if (typeof value.operation !== 'string' || !QUESTION_OPS.has(value.operation)) {
    throw new Error('Invalid operation type.');
  }
  if (typeof value.timeMs !== 'number' || !Number.isFinite(value.timeMs) || value.timeMs < 0) {
    throw new Error('Invalid problem time.');
  }
  if (typeof value.answer !== 'number' || !Number.isFinite(value.answer)) {
    throw new Error('Invalid answer.');
  }
  return {
    problem: value.problem,
    operation: value.operation as QuestionRecord['operation'],
    timeMs: value.timeMs,
    answer: value.answer,
  };
}

function isStoredDuration(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isInteger(value) && value > 0);
}

function isWhole(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
