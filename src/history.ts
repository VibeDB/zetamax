import { formatClock } from './format';
import { isRecord, isStoredDuration } from './guards';
import { formatPaceValue, formatTwoMinuteAverage, twoMinuteAverage } from './recap';
import {
  adaptiveEnabled,
  combinationLabel,
  countInHistoryEnabled,
  drillSettingsJson,
  isSettings,
  stableSettingsJson,
} from './settings';
import type { QuestionRecord, RangePair, SessionRecord, Settings } from './types';
import { OPERATIONS, OP_LABEL } from './types';

export const HISTORY_KEY = 'zetamax.history.v1';

export function serializeHistory(sessions: SessionRecord[]): string {
  return JSON.stringify({ version: 1, sessions }, null, 2);
}

export function parseHistory(json: string): SessionRecord[] {
  return readHistoryList(json).map(parseSession);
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
    const sessions: SessionRecord[] = [];
    for (const item of readHistoryList(raw)) {
      try {
        sessions.push(parseSession(item));
      } catch {
        // Skip a corrupt stored session and keep the rest.
      }
    }
    return sessions;
  } catch {
    return [];
  }
}

export function saveHistory(storage: Pick<Storage, 'setItem'>, sessions: SessionRecord[]): void {
  storage.setItem(HISTORY_KEY, serializeHistory(sessions));
}

/** Keep the in-memory list unchanged when the drill was not counted. */
export function countedHistory(
  sessions: SessionRecord[],
  record: SessionRecord,
  count: boolean,
): SessionRecord[] {
  return count ? [...sessions, record] : sessions;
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

const TWO_MINUTES_MS = 120_000;
/** Remainders shorter than this merge into the previous chunk so a few seconds cannot spike the chart. */
export const MIN_CHUNK_MS = 30_000;

export interface TimeChunk {
  startMs: number;
  endMs: number;
  durationMs: number;
  score: number;
}

export function scoreSeries(sessions: SessionRecord[]): ScoreSeries[] {
  const groups = new Map<string, ScoreSeries>();
  const ordered = sessions.slice().sort((a, b) => a.date.localeCompare(b.date));
  for (const session of ordered) {
    const points = sessionScorePoints(session);
    if (points.length === 0) continue;
    const key = drillSettingsJson(session.settings);
    let series = groups.get(key);
    if (!series) {
      series = { key, label: combinationLabel(session.settings, false), points: [] };
      groups.set(key, series);
    }
    series.points.push(...points);
  }
  for (const series of groups.values()) {
    series.points.sort((a, b) => a.t - b.t);
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label));
}

export function sessionScorePoints(session: SessionRecord): ScorePoint[] {
  if (!Number.isFinite(session.elapsedMs) || session.elapsedMs <= 0) return [];
  const ended = Date.parse(session.date);
  const tEnd = Number.isNaN(ended) ? 0 : ended;
  if (session.elapsedMs <= TWO_MINUTES_MS) {
    const pace = twoMinuteAverage(session.score, session.elapsedMs);
    const title = formatTwoMinuteAverage(session.score, session.elapsedMs);
    if (pace === null || title === null) return [];
    return [{ t: tEnd, score: pace, title }];
  }

  const startedAt = tEnd - session.elapsedMs;
  return twoMinuteChunks(session).flatMap((chunk) => {
    const pace = twoMinuteAverage(chunk.score, chunk.durationMs);
    if (pace === null) return [];
    const window = `${formatClock(chunk.startMs)}–${formatClock(chunk.endMs)}`;
    return [
      {
        t: startedAt + chunk.endMs,
        score: pace,
        title: `${window} · ${formatPaceValue(pace)} / 2 min`,
      },
    ];
  });
}

/** Split a session longer than 2 minutes into consecutive 2-minute windows. */
export function twoMinuteChunks(session: Pick<SessionRecord, 'elapsedMs' | 'questions'>): TimeChunk[] {
  const elapsed = session.elapsedMs;
  if (!Number.isFinite(elapsed) || elapsed <= 0) return [];
  if (elapsed <= TWO_MINUTES_MS) {
    return [{ startMs: 0, endMs: elapsed, durationMs: elapsed, score: session.questions.length }];
  }

  const scores: number[] = [];
  let cursor = 0;
  for (const question of session.questions) {
    cursor += Math.max(0, question.timeMs);
    const index = chunkIndex(cursor, elapsed);
    scores[index] = (scores[index] ?? 0) + 1;
  }

  const lastIndex = Math.max(0, Math.ceil(elapsed / TWO_MINUTES_MS) - 1);
  const chunks: TimeChunk[] = [];
  for (let index = 0; index <= lastIndex; index++) {
    const startMs = index * TWO_MINUTES_MS;
    const endMs = Math.min(elapsed, (index + 1) * TWO_MINUTES_MS);
    chunks.push({
      startMs,
      endMs,
      durationMs: endMs - startMs,
      score: scores[index] ?? 0,
    });
  }

  if (chunks.length >= 2) {
    const tail = chunks[chunks.length - 1]!;
    if (tail.durationMs < MIN_CHUNK_MS) {
      const previous = chunks[chunks.length - 2]!;
      previous.endMs = tail.endMs;
      previous.durationMs = previous.endMs - previous.startMs;
      previous.score += tail.score;
      chunks.pop();
    }
  }
  return chunks;
}

function chunkIndex(answeredAt: number, elapsedMs: number): number {
  const t = Math.min(Math.max(answeredAt, 0), elapsedMs);
  if (t <= 0) return 0;
  return Math.floor((t - 1) / TWO_MINUTES_MS);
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

function readHistoryList(json: string): unknown[] {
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
  return raw;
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
  const settings = {
    ...value.settings,
    adaptive: adaptiveEnabled(value.settings),
    countInHistory: countInHistoryEnabled(value.settings),
  };
  if (!hasIntegerSettings(settings)) throw new Error('Invalid session settings.');
  if (!isWhole(value.score) || value.score < 0) throw new Error('Invalid score.');
  if (!isStoredDuration(value.durationSec) || settings.durationSec !== value.durationSec) {
    throw new Error('Invalid duration.');
  }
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
  if (typeof value.operation !== 'string' || !isQuestionOperation(value.operation)) {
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
    operation: value.operation,
    timeMs: value.timeMs,
    answer: value.answer,
  };
}

function isQuestionOperation(value: string): value is QuestionRecord['operation'] {
  return value === 'add' || value === 'sub' || value === 'mul' || value === 'div' || value === 'chain';
}

function hasIntegerSettings(settings: Settings): boolean {
  if (!OPERATIONS.every((operation) => isIntegerRange(settings.standard.ranges[operation]))) return false;
  if (settings.mode !== 'chain') return true;
  const chain = settings.chain;
  return (
    Number.isInteger(chain.opCount) &&
    chain.opCount >= 2 &&
    chain.opCount <= 4 &&
    Number.isInteger(chain.min) &&
    Number.isInteger(chain.max) &&
    chain.min >= 0 &&
    chain.max <= 99999 &&
    chain.min <= chain.max
  );
}

function isIntegerRange(range: RangePair): boolean {
  const values = [range.leftMin, range.leftMax, range.rightMin, range.rightMax];
  if (values.some((value) => !Number.isInteger(value) || value < 0 || value > 99999)) return false;
  return range.leftMin <= range.leftMax && range.rightMin <= range.rightMax;
}

function isWhole(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}
