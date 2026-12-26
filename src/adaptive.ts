import { generateChain, groupingPossible } from './chain';
import { evaluate } from './evaluate';
import type { Rng } from './rng';
import { generateStandard } from './standard';
import type {
  ChainConfig,
  Operation,
  Operator,
  QuestionRecord,
  SessionRecord,
  Settings,
  StandardConfig,
} from './types';
import { OPERATORS } from './types';

export const COOLDOWN = 12;
export const WEIGHTED_SHARE = 0.75;
export const MIN_OBSERVATIONS = 8;
export const RELATIVE_MIN = 0.15;
export const RELATIVE_MAX = 3.5;
export const EMA_ALPHA = 0.35;
export const PATTERN_FLOOR = 0.08;
export const FAST_EXACT = 0.9;
export const WEIGHT_POWER = 2;
/** Absolute pause that is treated as an interruption, not a hard question. */
export const DISTRACTION_MS = 25_000;
/** Relative pause versus the user's median for that operation. */
export const DISTRACTION_RATIO = 6;
/** Relative distraction also needs a long absolute time so hard 3×2 or chains stay in the model. */
export const DISTRACTION_FLOOR_MS = 15_000;

const HARD_FACTORS = new Set([7, 8, 9, 11, 12]);
const TABLE_MIN = 2;
const TABLE_MAX = 12;
const PATTERN_SAMPLES = 18;
const UNIFORM_ATTEMPTS = 24;
const EXACT_SHARE = 0.45;
const SLOW_EXACT = 1.05;

export interface DrillProblem {
  prompt: string;
  answer: number;
  operation: QuestionRecord['operation'];
}

interface ExactStat {
  ema: number;
  operation: QuestionRecord['operation'];
  answer: number;
}

export interface WeightProfile {
  standardObservations: number;
  chainObservations: number;
  exact: Map<string, ExactStat>;
  patterns: Map<string, number>;
}

export interface RankedProblem {
  problem: string;
  answer: number;
  operation: QuestionRecord['operation'];
  relativeScore: number;
  avgMs: number;
  observations: number;
}

export interface RankProblemsOptions {
  operation?: QuestionRecord['operation'] | 'all';
  order?: 'hardest' | 'easiest';
}

interface ParsedStandard {
  left: number;
  right: number;
  operation: Operation;
}

const STANDARD_PROMPT = /^(\d+)\s*([+−\-×x*÷/])\s*(\d+)$/;

export function emptyProfile(): WeightProfile {
  return {
    standardObservations: 0,
    chainObservations: 0,
    exact: new Map(),
    patterns: new Map(),
  };
}

export function relativeScore(timeMs: number, medianMs: number): number {
  if (!(medianMs > 0) || !Number.isFinite(timeMs) || timeMs < 0) return 1;
  const ratio = timeMs / medianMs;
  if (ratio < RELATIVE_MIN) return RELATIVE_MIN;
  if (ratio > RELATIVE_MAX) return RELATIVE_MAX;
  return ratio;
}

export function isDistractionTime(timeMs: number, medianMs: number): boolean {
  if (!Number.isFinite(timeMs) || timeMs < 0) return true;
  if (timeMs > DISTRACTION_MS) return true;
  return medianMs > 0 && timeMs > DISTRACTION_FLOOR_MS && timeMs > medianMs * DISTRACTION_RATIO;
}

export function updateEma(previous: number | undefined, sample: number, alpha = EMA_ALPHA): number {
  if (previous === undefined) return sample;
  return alpha * sample + (1 - alpha) * previous;
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0;
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

export function classifyProblem(problem: string, operation: QuestionRecord['operation']): string[] {
  if (operation === 'chain') return classifyChain(problem);
  const parsed = parseStandard(problem);
  if (!parsed) return [`op:${operation}`];
  if (parsed.operation === 'add') return classifyAdd(parsed.left, parsed.right);
  if (parsed.operation === 'sub') return classifySub(parsed.left, parsed.right);
  if (parsed.operation === 'mul') return classifyMul(parsed.left, parsed.right);
  return classifyDiv(parsed.left, parsed.right);
}

export function problemFitsSettings(
  problem: string,
  operation: QuestionRecord['operation'],
  settings: Settings,
): boolean {
  if (settings.mode === 'chain') {
    return operation === 'chain' && chainFits(problem, settings.chain);
  }
  if (operation === 'chain') return false;
  return standardFits(problem, operation, settings.standard);
}

export function buildProfile(sessions: readonly SessionRecord[], live: readonly QuestionRecord[] = []): WeightProfile {
  const usable = usableQuestions(sessions, live);
  const paces = paceByOperation(usable);

  const profile = emptyProfile();
  for (const question of usable) {
    observe(profile, question, paces.get(question.operation) ?? 0);
  }
  return profile;
}

/** Questions that survive the same distraction filters `buildProfile` uses. */
export function usableQuestions(
  sessions: readonly SessionRecord[],
  live: readonly QuestionRecord[] = [],
): QuestionRecord[] {
  const questions = chronologicalQuestions(sessions, live);
  const paced = questions.filter((question) => question.timeMs <= DISTRACTION_MS);
  const roughPaces = paceByOperation(paced);
  return paced.filter((question) => !isDistractionTime(question.timeMs, roughPaces.get(question.operation) ?? 0));
}

/**
 * Rank answered problems with the adaptive EMA, using the same distraction
 * filtering and relative-to-median scores as the drill weights.
 */
export function rankedProblems(
  sessions: readonly SessionRecord[],
  options: RankProblemsOptions = {},
): RankedProblem[] {
  const profile = buildProfile(sessions);
  const usable = usableQuestions(sessions);
  const paces = paceByOperation(usable);
  const stats = new Map<string, { sum: number; count: number }>();
  for (const question of usable) {
    if (isDistractionTime(question.timeMs, paces.get(question.operation) ?? 0)) continue;
    if (!profile.exact.has(question.problem)) continue;
    const bucket = stats.get(question.problem) ?? { sum: 0, count: 0 };
    bucket.sum += question.timeMs;
    bucket.count += 1;
    stats.set(question.problem, bucket);
  }

  const operation = options.operation ?? 'all';
  const rows: RankedProblem[] = [];
  for (const [problem, exact] of profile.exact) {
    if (operation !== 'all' && exact.operation !== operation) continue;
    const bucket = stats.get(problem);
    if (!bucket || bucket.count === 0) continue;
    rows.push({
      problem,
      answer: exact.answer,
      operation: exact.operation,
      relativeScore: exact.ema,
      avgMs: bucket.sum / bucket.count,
      observations: bucket.count,
    });
  }

  const hardestFirst = options.order !== 'easiest';
  rows.sort((a, b) => {
    const delta = hardestFirst ? b.relativeScore - a.relativeScore : a.relativeScore - b.relativeScore;
    return delta || a.problem.localeCompare(b.problem);
  });
  return rows;
}

function paceByOperation(questions: readonly QuestionRecord[]): Map<QuestionRecord['operation'], number> {
  const times = new Map<QuestionRecord['operation'], number[]>();
  for (const question of questions) {
    const bucket = times.get(question.operation) ?? [];
    bucket.push(question.timeMs);
    times.set(question.operation, bucket);
  }
  const paces = new Map<QuestionRecord['operation'], number>();
  const fallback = median(questions.map((question) => question.timeMs));
  for (const operation of ['add', 'sub', 'mul', 'div', 'chain'] as const) {
    const bucket = times.get(operation) ?? [];
    paces.set(operation, bucket.length >= 3 ? median(bucket) : fallback);
  }
  return paces;
}

export function generateDrillProblem(
  settings: Settings,
  rng: Rng,
  profile: WeightProfile,
  recent: readonly string[],
): DrillProblem {
  if (!settings.adaptive) return generateUniform(settings, rng);
  const seen = recentProblems(recent);
  const enough =
    settings.mode === 'chain'
      ? profile.chainObservations >= MIN_OBSERVATIONS
      : profile.standardObservations >= MIN_OBSERVATIONS;
  if (!enough || rng() >= WEIGHTED_SHARE) {
    return generateUniformAvoiding(settings, rng, seen);
  }
  return pickWeighted(settings, rng, profile, seen) ?? generateUniformAvoiding(settings, rng, seen);
}

export function recentProblems(problems: readonly string[], limit = COOLDOWN): string[] {
  return problems.slice(-limit);
}

function chronologicalQuestions(sessions: readonly SessionRecord[], live: readonly QuestionRecord[]): QuestionRecord[] {
  const ordered = sessions.slice().sort((a, b) => a.date.localeCompare(b.date));
  const questions: QuestionRecord[] = [];
  for (const session of ordered) {
    questions.push(...session.questions);
  }
  questions.push(...live);
  return questions;
}

function observe(profile: WeightProfile, question: QuestionRecord, pace: number): void {
  if (isDistractionTime(question.timeMs, pace)) return;
  const relative = relativeScore(question.timeMs, pace);
  if (question.operation === 'chain') profile.chainObservations += 1;
  else profile.standardObservations += 1;

  const previous = profile.exact.get(question.problem);
  profile.exact.set(question.problem, {
    ema: updateEma(previous?.ema, relative),
    operation: question.operation,
    answer: question.answer,
  });

  for (const key of classifyProblem(question.problem, question.operation)) {
    profile.patterns.set(key, updateEma(profile.patterns.get(key), relative));
  }
}

function pickWeighted(
  settings: Settings,
  rng: Rng,
  profile: WeightProfile,
  recent: readonly string[],
): DrillProblem | null {
  const exact = exactCandidates(profile, settings, recent);
  if (exact.length > 0 && rng() < EXACT_SHARE) {
    return pickByWeight(rng, exact, (problem) => samplingWeight(profile.exact.get(problem.prompt)?.ema ?? 1));
  }
  return settings.mode === 'chain'
    ? pickPatternChain(settings.chain, rng, profile, recent)
    : pickPatternStandard(settings.standard, rng, profile, recent);
}

function exactCandidates(profile: WeightProfile, settings: Settings, recent: readonly string[]): DrillProblem[] {
  const blocked = new Set(recent);
  const candidates: DrillProblem[] = [];
  for (const [prompt, stat] of profile.exact) {
    if (stat.ema < SLOW_EXACT || blocked.has(prompt)) continue;
    if (!problemFitsSettings(prompt, stat.operation, settings)) continue;
    const answer = answerFor(prompt, stat.operation);
    if (answer === null || answer !== stat.answer) continue;
    candidates.push({ prompt, answer, operation: stat.operation });
  }
  return candidates;
}

function pickPatternStandard(
  config: StandardConfig,
  rng: Rng,
  profile: WeightProfile,
  recent: readonly string[],
): DrillProblem | null {
  const blocked = new Set(recent);
  const candidates: DrillProblem[] = [];
  for (let attempt = 0; attempt < PATTERN_SAMPLES; attempt++) {
    const problem = generateStandard(config, rng);
    if (blocked.has(problem.prompt)) continue;
    candidates.push(problem);
  }
  if (candidates.length === 0) return null;
  return pickByWeight(rng, candidates, (problem) => patternWeight(profile, problem));
}

function pickPatternChain(
  config: ChainConfig,
  rng: Rng,
  profile: WeightProfile,
  recent: readonly string[],
): DrillProblem | null {
  const blocked = new Set(recent);
  const candidates: DrillProblem[] = [];
  for (let attempt = 0; attempt < PATTERN_SAMPLES; attempt++) {
    try {
      const problem = generateChain(config, rng);
      if (blocked.has(problem.prompt)) continue;
      candidates.push(problem);
    } catch {
      break;
    }
  }
  if (candidates.length === 0) return null;
  return pickByWeight(rng, candidates, (problem) => patternWeight(profile, problem));
}

export function patternWeight(profile: WeightProfile, problem: DrillProblem): number {
  const keys = classifyProblem(problem.prompt, problem.operation);
  let total = 0;
  let count = 0;
  for (const key of keys) {
    const ema = profile.patterns.get(key);
    if (ema === undefined) continue;
    total += ema;
    count += 1;
  }
  const exact = profile.exact.get(problem.prompt)?.ema;
  let score = count === 0 ? 1 : total / count;
  if (exact !== undefined && exact < FAST_EXACT) {
    score = exact;
  } else if (exact !== undefined) {
    score = (total + exact) / (count + 1);
  }
  const roundKey = keys.find((key) => key.endsWith(':round10'));
  const roundEma = roundKey === undefined ? undefined : profile.patterns.get(roundKey);
  if (roundEma !== undefined && roundEma < FAST_EXACT) {
    score = Math.min(score, roundEma);
  }
  return samplingWeight(score);
}

export function samplingWeight(score: number): number {
  return Math.max(PATTERN_FLOOR, score) ** WEIGHT_POWER;
}

function pickByWeight<T>(rng: Rng, items: readonly T[], weightOf: (item: T) => number): T {
  let sum = 0;
  const weights = items.map((item) => {
    const weight = Math.max(0, weightOf(item));
    sum += weight;
    return weight;
  });
  if (sum <= 0) return items[0] as T;
  let ticket = rng() * sum;
  for (let i = 0; i < items.length; i++) {
    ticket -= weights[i] ?? 0;
    if (ticket <= 0) return items[i] as T;
  }
  return items[items.length - 1] as T;
}

function generateUniform(settings: Settings, rng: Rng): DrillProblem {
  if (settings.mode === 'chain') return generateChain(settings.chain, rng);
  return generateStandard(settings.standard, rng);
}

function generateUniformAvoiding(settings: Settings, rng: Rng, recent: readonly string[]): DrillProblem {
  const blocked = new Set(recent);
  let fallback = generateUniform(settings, rng);
  if (!blocked.has(fallback.prompt)) return fallback;
  for (let attempt = 0; attempt < UNIFORM_ATTEMPTS; attempt++) {
    const problem = generateUniform(settings, rng);
    if (!blocked.has(problem.prompt)) return problem;
    fallback = problem;
  }
  return fallback;
}

function parseStandard(problem: string): ParsedStandard | null {
  const match = STANDARD_PROMPT.exec(problem.trim());
  if (!match) return null;
  const left = Number(match[1]);
  const right = Number(match[3]);
  const operation = operationFromSymbol(match[2] ?? '');
  if (!operation || !Number.isInteger(left) || !Number.isInteger(right)) return null;
  return { left, right, operation };
}

function operationFromSymbol(symbol: string): Operation | null {
  if (symbol === '+') return 'add';
  if (symbol === '−' || symbol === '-') return 'sub';
  if (symbol === '×' || symbol === 'x' || symbol === '*') return 'mul';
  if (symbol === '÷' || symbol === '/') return 'div';
  return null;
}

function standardFits(problem: string, operation: Operation, config: StandardConfig): boolean {
  const parsed = parseStandard(problem);
  if (!parsed || parsed.operation !== operation) return false;
  if (!config.enabled[operation]) return false;
  const range = config.ranges[operation];
  if (operation === 'add' || operation === 'mul') {
    return inRange(parsed.left, range.leftMin, range.leftMax) && inRange(parsed.right, range.rightMin, range.rightMax);
  }
  if (operation === 'sub') {
    const answer = parsed.left - parsed.right;
    return (
      answer >= 0 &&
      inRange(parsed.right, range.leftMin, range.leftMax) &&
      inRange(answer, range.rightMin, range.rightMax)
    );
  }
  if (parsed.right === 0 || parsed.left % parsed.right !== 0) return false;
  const quotient = parsed.left / parsed.right;
  return (
    inRange(parsed.right, Math.max(range.leftMin, 1), range.leftMax) &&
    inRange(quotient, range.rightMin, range.rightMax)
  );
}

function chainFits(problem: string, config: ChainConfig): boolean {
  let answer: number;
  try {
    answer = evaluate(problem);
  } catch {
    return false;
  }
  if (!Number.isInteger(answer) || answer < 0) return false;
  const operators = chainOperators(problem);
  if (operators.length !== config.opCount) return false;
  if (operators.some((operator) => !config.operators[operator])) return false;
  const leaves = chainLeaves(problem);
  if (leaves.length === 0 || leaves.some((value) => value < config.min || value > config.max)) return false;
  const grouped = problem.includes('(');
  if (!config.parentheses && grouped) return false;
  if (config.parentheses && groupingPossible(config) && !grouped) return false;
  return true;
}

function answerFor(problem: string, operation: QuestionRecord['operation']): number | null {
  if (operation === 'chain') {
    try {
      return evaluate(problem);
    } catch {
      return null;
    }
  }
  const parsed = parseStandard(problem);
  if (!parsed || parsed.operation !== operation) return null;
  if (operation === 'add') return parsed.left + parsed.right;
  if (operation === 'mul') return parsed.left * parsed.right;
  if (operation === 'sub') return parsed.left - parsed.right;
  if (parsed.right === 0 || parsed.left % parsed.right !== 0) return null;
  return parsed.left / parsed.right;
}

function classifyAdd(left: number, right: number): string[] {
  const keys = [
    'op:add',
    additionHasCarry(left, right) ? 'add:carry' : 'add:no-carry',
    `add:digits:${digitCount(left)}x${digitCount(right)}`,
  ];
  if (isRoundTen(left) || isRoundTen(right)) keys.push('add:round10');
  return keys;
}

function classifySub(minuend: number, subtrahend: number): string[] {
  const keys = [
    'op:sub',
    subtractionHasBorrow(minuend, subtrahend) ? 'sub:borrow' : 'sub:no-borrow',
    `sub:digits:${digitCount(minuend)}x${digitCount(subtrahend)}`,
  ];
  if (isRoundTen(minuend) || isRoundTen(subtrahend)) keys.push('sub:round10');
  return keys;
}

function classifyMul(left: number, right: number): string[] {
  const keys = ['op:mul', `mul:digits:${digitCount(left)}x${digitCount(right)}`];
  addTableKeys(keys, 'mul', left);
  addTableKeys(keys, 'mul', right);
  const round = isRoundTen(left) || isRoundTen(right);
  if (round) keys.push('mul:round10');
  if (!round && (HARD_FACTORS.has(left) || HARD_FACTORS.has(right))) keys.push('mul:hard-factor');
  return keys;
}

function classifyDiv(dividend: number, divisor: number): string[] {
  const quotient = divisor === 0 ? 0 : dividend / divisor;
  const keys = ['op:div', `div:digits:${digitCount(dividend)}÷${digitCount(divisor)}`];
  addTableKeys(keys, 'div', divisor);
  const round = isRoundTen(dividend) || isRoundTen(divisor) || (Number.isInteger(quotient) && isRoundTen(quotient));
  if (round) keys.push('div:round10');
  if (!round && HARD_FACTORS.has(divisor)) keys.push('div:hard-divisor');
  if (Number.isInteger(quotient)) keys.push(`div:quotient-digits:${digitCount(quotient)}`);
  return keys;
}

function isRoundTen(value: number): boolean {
  return value !== 0 && Math.abs(value) % 10 === 0;
}

function classifyChain(problem: string): string[] {
  const operators = chainOperators(problem);
  const keys = [`chain:count:${operators.length}`, problem.includes('(') ? 'chain:parens' : 'chain:plain'];
  const unique = [...new Set(operators)].sort();
  keys.push(`chain:ops:${unique.join('')}`);
  for (const operator of unique) keys.push(`chain:has:${operator}`);
  const low = operators.some((operator) => operator === '+' || operator === '-');
  const high = operators.some((operator) => operator === '*' || operator === '/');
  if (low && high) keys.push('chain:mixed');
  return keys;
}

function addTableKeys(keys: string[], operation: 'mul' | 'div', value: number): void {
  if (value >= TABLE_MIN && value <= TABLE_MAX) keys.push(`${operation}:table:${value}`);
}

function additionHasCarry(left: number, right: number): boolean {
  let a = left;
  let b = right;
  let carry = 0;
  while (a > 0 || b > 0 || carry > 0) {
    const sum = (a % 10) + (b % 10) + carry;
    if (sum >= 10) return true;
    carry = Math.floor(sum / 10);
    a = Math.floor(a / 10);
    b = Math.floor(b / 10);
  }
  return false;
}

function subtractionHasBorrow(minuend: number, subtrahend: number): boolean {
  let top = minuend;
  let bottom = subtrahend;
  let borrow = 0;
  while (top > 0 || bottom > 0 || borrow > 0) {
    const digit = (top % 10) - borrow;
    if (digit < bottom % 10) return true;
    borrow = 0;
    top = Math.floor(top / 10);
    bottom = Math.floor(bottom / 10);
  }
  return false;
}

function digitCount(value: number): number {
  return String(Math.abs(value)).length;
}

function chainOperators(problem: string): Operator[] {
  const text = normalizeChain(problem);
  const operators: Operator[] = [];
  for (const char of text) {
    if ((OPERATORS as readonly string[]).includes(char)) operators.push(char as Operator);
  }
  return operators;
}

function chainLeaves(problem: string): number[] {
  return [...normalizeChain(problem).matchAll(/\d+/g)].map((match) => Number(match[0]));
}

function normalizeChain(problem: string): string {
  return problem.replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-').replaceAll('–', '-');
}

function inRange(value: number, min: number, max: number): boolean {
  return value >= min && value <= max;
}
