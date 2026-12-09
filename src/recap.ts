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
