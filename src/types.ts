export type Operation = 'add' | 'sub' | 'mul' | 'div';

export type Operator = '+' | '-' | '*' | '/';

export interface RangePair {
  leftMin: number;
  leftMax: number;
  rightMin: number;
  rightMax: number;
}

export interface StandardConfig {
  enabled: Record<Operation, boolean>;
  ranges: Record<Operation, RangePair>;
}

export interface ChainConfig {
  opCount: number;
  min: number;
  max: number;
  parentheses: boolean;
  operators: Record<Operator, boolean>;
}

export interface Settings {
  mode: 'standard' | 'chain';
  /** Null is an unlimited drill. */
  durationSec: number | null;
  /** When true, slower problems and patterns appear more often. Missing saved values mean false. */
  adaptive: boolean;
  /** When false, the recap is shown but the session is not saved. Missing saved values mean true. */
  countInHistory: boolean;
  standard: StandardConfig;
  chain: ChainConfig;
}

export interface QuestionRecord {
  problem: string;
  operation: Operation | 'chain';
  timeMs: number;
  answer: number;
}

export interface SessionRecord {
  id: string;
  date: string;
  mode: 'standard' | 'chain';
  settings: Settings;
  score: number;
  /** Null when the drill had no time limit. */
  durationSec: number | null;
  elapsedMs: number;
  completed: boolean;
  questions: QuestionRecord[];
}

export const OPERATIONS: Operation[] = ['add', 'sub', 'mul', 'div'];

export const OPERATORS: Operator[] = ['+', '-', '*', '/'];

export const OP_LABEL: Record<Operation | 'chain', string> = {
  add: 'Addition',
  sub: 'Subtraction',
  mul: 'Multiplication',
  div: 'Division',
  chain: 'Chains',
};
