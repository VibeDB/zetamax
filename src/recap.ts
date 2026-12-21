import type { QuestionRecord } from './types';

export const RECAP_LIMIT = 5;

const ORDER: QuestionRecord['operation'][] = ['add', 'sub', 'mul', 'div', 'chain'];

export const OPERATION_MARK: Record<QuestionRecord['operation'], string> = {
  add: '+',
  sub: '−',
  mul: '×',
  div: '÷',
  chain: 'Chain',
};

export interface OperationBreakdown {
  operation: QuestionRecord['operation'];
  mark: string;
  count: number;
  avgMs: number;
}

export interface SlowAnswer {
  problem: string;
  answer: number;
  timeMs: number;
}

export interface DrillRecap {
  score: number;
  averageMs: number;
  operations: OperationBreakdown[];
  slowest: SlowAnswer[];
}

/**
 * Summarizes one drill from the problems it recorded.
 * Finished and Esc-ended drills use the same numbers; only the recorded answers matter.
 */
export function drillRecap(questions: readonly QuestionRecord[], limit = RECAP_LIMIT): DrillRecap {
  const score = questions.length;
  const averageMs = score === 0 ? 0 : questions.reduce((sum, question) => sum + question.timeMs, 0) / score;
  const buckets = new Map<QuestionRecord['operation'], { sum: number; count: number }>();
  for (const question of questions) {
    const bucket = buckets.get(question.operation) ?? { sum: 0, count: 0 };
    bucket.sum += question.timeMs;
    bucket.count += 1;
    buckets.set(question.operation, bucket);
  }
  const operations = ORDER.flatMap((operation) => {
    const bucket = buckets.get(operation);
    if (!bucket) return [];
    return [
      {
        operation,
        mark: OPERATION_MARK[operation],
        count: bucket.count,
        avgMs: bucket.sum / bucket.count,
      },
    ];
  });
  const slowest = questions
    .map((question, index) => ({ question, index }))
    .sort((a, b) => b.question.timeMs - a.question.timeMs || a.index - b.index)
    .slice(0, Math.max(0, limit))
    .map(({ question }) => ({
      problem: question.problem,
      answer: question.answer,
      timeMs: question.timeMs,
    }));
  return { score, averageMs, operations, slowest };
}

const TWO_MINUTES_MS = 120_000;

/**
 * Equivalent 2-minute Zetamac score at this drill's pace.
 * Null when no time elapsed, so the recap can omit the figure.
 */
export function twoMinuteAverage(score: number, elapsedMs: number): number | null {
  if (!Number.isFinite(score) || !Number.isFinite(elapsedMs) || elapsedMs <= 0) return null;
  if (score === 0) return 0;
  return score * (TWO_MINUTES_MS / elapsedMs);
}

/** Pace figure such as `54` or `54.5`, without a trailing `.0`. */
export function formatPaceValue(average: number): string {
  const rounded = Math.round(average * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/** Recap label such as `54 / 2 min` or `54.5 / 2 min`. Null when the average cannot be computed. */
export function formatTwoMinuteAverage(score: number, elapsedMs: number): string | null {
  const average = twoMinuteAverage(score, elapsedMs);
  if (average === null) return null;
  return `${formatPaceValue(average)} / 2 min`;
}
