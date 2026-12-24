import { evaluate } from './evaluate';
import { pick, randInt, shuffle } from './rng';
import type { Rng } from './rng';
import type { ChainConfig, Operator } from './types';
import { OPERATORS } from './types';

export type Expr =
  | { type: 'num'; value: number }
  | { type: 'bin'; op: Operator; left: Expr; right: Expr };

export interface ChainProblem {
  prompt: string;
  canonical: string;
  answer: number;
  operation: 'chain';
  expr: Expr;
}

const MAX_VALUE = 10_000_000;
const ATTEMPTS = 80;

const PREC: Record<Operator, number> = {
  '+': 1,
  '-': 1,
  '*': 2,
  '/': 2,
};

/**
 * Multi-step problems such as 47 + 38 * 2 or (125 - 48) / 7.
 * Every visible number stays inside the operand range, and every intermediate
 * value is a non-negative whole number. Parentheses are used only when they
 * change the result.
 */
export function generateChain(config: ChainConfig, rng: Rng): ChainProblem {
  const enabled = enabledOperators(config);
  if (enabled.length === 0) {
    throw new Error('No operators enabled');
  }
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const expr = config.parentheses && groupingPossible(config)
      ? buildGrouped(config, rng)
      : buildPlain(config, rng);
    if (!expr || !acceptable(expr, config)) continue;
    const canonical = render(expr);
    if (config.parentheses && groupingPossible(config) && !canonical.includes('(')) continue;
    if (!config.parentheses && canonical.includes('(')) continue;
    let answer: number;
    try {
      answer = evalExpr(expr);
    } catch {
      continue;
    }
    if (evaluate(canonical) !== answer) continue;
    return {
      prompt: prettify(canonical),
      canonical,
      answer,
      operation: 'chain',
      expr,
    };
  }
  throw new Error('Could not generate a chain with these settings');
}

export function evalExpr(expr: Expr): number {
  if (expr.type === 'num') return expr.value;
  const left = evalExpr(expr.left);
  const right = evalExpr(expr.right);
  if (expr.op === '+') return left + right;
  if (expr.op === '-') return left - right;
  if (expr.op === '*') return left * right;
  if (right === 0 || left % right !== 0) {
    throw new Error('Non-integer division');
  }
  return left / right;
}

function enabledOperators(config: ChainConfig): Operator[] {
  return OPERATORS.filter((op) => config.operators[op]);
}

export function groupingPossible(config: ChainConfig): boolean {
  const ops = enabledOperators(config);
  const low = ops.some((op) => PREC[op] === 1);
  const high = ops.some((op) => PREC[op] === 2);
  if (low && high) return true;
  return ops.includes('-') || ops.includes('/');
}

function acceptable(expr: Expr, config: ChainConfig): boolean {
  if (operatorCount(expr) !== config.opCount) return false;
  const used = operatorsIn(expr);
  if (used.some((op) => !config.operators[op])) return false;
  const leaves = leafValues(expr);
  if (leaves.some((value) => value < config.min || value > config.max)) return false;
  try {
    const nodes = nodeValues(expr);
    if (nodes.some((value) => !Number.isInteger(value) || value < 0 || value > MAX_VALUE)) {
      return false;
    }
  } catch {
    return false;
  }
  return true;
}

function operatorCount(expr: Expr): number {
  if (expr.type === 'num') return 0;
  return 1 + operatorCount(expr.left) + operatorCount(expr.right);
}

function operatorsIn(expr: Expr): Operator[] {
  if (expr.type === 'num') return [];
  return [expr.op, ...operatorsIn(expr.left), ...operatorsIn(expr.right)];
}

function leafValues(expr: Expr): number[] {
  if (expr.type === 'num') return [expr.value];
  return [...leafValues(expr.left), ...leafValues(expr.right)];
}

function nodeValues(expr: Expr): number[] {
  if (expr.type === 'num') return [expr.value];
  return [...nodeValues(expr.left), ...nodeValues(expr.right), evalExpr(expr)];
}

function num(value: number): Expr {
  return { type: 'num', value };
}

function bin(op: Operator, left: Expr, right: Expr): Expr {
  return { type: 'bin', op, left, right };
}

function render(expr: Expr, parentPrec = 0, isRight = false): string {
  if (expr.type === 'num') return String(expr.value);
  const prec = PREC[expr.op];
  const text = `${render(expr.left, prec, false)} ${expr.op} ${render(expr.right, prec, true)}`;
  if (prec < parentPrec || (prec === parentPrec && isRight)) return `(${text})`;
  return text;
}

function prettify(canonical: string): string {
  return canonical.replaceAll('*', '×').replaceAll('/', '÷').replaceAll('-', '−');
}

function divisorsInRange(value: number, min: number, max: number): number[] {
  const divisors: number[] = [];
  const lo = Math.max(min, 1);
  for (let divisor = lo; divisor <= max; divisor++) {
    if (value % divisor === 0) divisors.push(divisor);
  }
  return divisors;
}

function applyLeaf(left: Expr, op: Operator, config: ChainConfig, rng: Rng, opsAfter: number): Expr | null {
  const value = evalExpr(left);
  if (!Number.isInteger(value) || value < 0) return null;

  if (op === '+') {
    const right = randInt(rng, config.min, config.max);
    if (value + right > MAX_VALUE) return null;
    return bin('+', left, num(right));
  }

  if (op === '-') {
    const reserve = opsAfter * config.min;
    const maxTake = value - reserve;
    if (maxTake < config.min) return null;
    const hi = Math.min(config.max, maxTake);
    if (hi < config.min) return null;
    return bin('-', left, num(randInt(rng, config.min, hi)));
  }

  if (op === '*') {
    const room = value === 0 ? config.max : Math.floor(MAX_VALUE / value);
    const hi = Math.min(config.max, room);
    if (hi < config.min) return null;
    return bin('*', left, num(randInt(rng, config.min, hi)));
  }

  const divisors = divisorsInRange(value, config.min, config.max);
  if (divisors.length === 0) return null;
  return bin('/', left, num(pick(rng, divisors)));
}

function buildLeftFold(config: ChainConfig, rng: Rng, ops: Operator[], count: number): Expr | null {
  const start = startingValue(config, rng, ops, count);
  if (start === null) return null;
  let expr: Expr = num(start);
  let prevPrec = Infinity;
  for (let i = 0; i < count; i++) {
    const pool = ops.filter((op) => PREC[op] <= prevPrec);
    if (pool.length === 0) return null;
    const next = applyAny(expr, pool, config, rng, count - i - 1);
    if (!next) return null;
    expr = next.expr;
    prevPrec = PREC[next.op];
  }
  return expr;
}

function startingValue(config: ChainConfig, rng: Rng, ops: Operator[], count: number): number | null {
  if (ops.length === 1 && ops[0] === '-') {
    const lo = config.min * count;
    if (lo > config.max) return null;
    return randInt(rng, Math.max(config.min, lo), config.max);
  }
  return randInt(rng, config.min, config.max);
}

function applyAny(
  expr: Expr,
  pool: readonly Operator[],
  config: ChainConfig,
  rng: Rng,
  opsAfter: number,
): { expr: Expr; op: Operator } | null {
  for (const op of shuffle(rng, pool)) {
    const next = applyLeaf(expr, op, config, rng, opsAfter);
    if (next) return { expr: next, op };
  }
  return null;
}

/** a + b * c * d, which needs no parentheses under standard precedence. */
function buildHighOnRight(config: ChainConfig, rng: Rng): Expr | null {
  const ops = enabledOperators(config);
  const lows = ops.filter((op) => PREC[op] === 1);
  const highs = ops.filter((op) => PREC[op] === 2);
  if (lows.length === 0 || highs.length === 0 || config.opCount < 2) return null;
  const right = buildLeftFold(config, rng, highs, config.opCount - 1);
  if (!right) return null;
  const rightValue = evalExpr(right);
  const low = pick(rng, lows);
  if (low === '+') {
    const left = randInt(rng, config.min, config.max);
    if (left + rightValue > MAX_VALUE) return null;
    return bin('+', num(left), right);
  }
  const lo = Math.max(config.min, rightValue);
  if (lo > config.max) return null;
  return bin('-', num(randInt(rng, lo, config.max)), right);
}

function buildPlain(config: ChainConfig, rng: Rng): Expr | null {
  const ops = enabledOperators(config);
  if (rng() < 0.45) {
    const shaped = buildHighOnRight(config, rng);
    if (shaped && !render(shaped).includes('(')) return shaped;
  }
  const folded = buildLeftFold(config, rng, ops, config.opCount);
  if (!folded || render(folded).includes('(')) return null;
  return folded;
}

function buildGrouped(config: ChainConfig, rng: Rng): Expr | null {
  const core = buildParenCore(config, rng);
  if (!core) return null;
  let expr = core;
  for (let extra = 2; extra < config.opCount; extra++) {
    const extended = extendWithLeaf(expr, config, rng);
    if (!extended) return null;
    expr = extended;
  }
  return expr;
}

function extendWithLeaf(expr: Expr, config: ChainConfig, rng: Rng): Expr | null {
  const value = evalExpr(expr);
  for (const op of shuffle(rng, enabledOperators(config))) {
    const next = applyLeaf(expr, op, config, rng, 0);
    if (!next) continue;
    if (evalExpr(next) < 0 || evalExpr(next) > MAX_VALUE) continue;
    if (value === evalExpr(next) && op === '-') continue;
    return next;
  }
  return null;
}

type Pattern = (config: ChainConfig, rng: Rng) => Expr | null;

const PATTERNS: Pattern[] = [
  patternAddMul,
  patternSubMul,
  patternAddDiv,
  patternSubDiv,
  patternMulAdd,
  patternMulSub,
  patternSubAssoc,
  patternAddSubGroup,
  patternSubAdd,
  patternDivDiv,
  patternDivMul,
];

function buildParenCore(config: ChainConfig, rng: Rng): Expr | null {
  for (const pattern of shuffle(rng, PATTERNS)) {
    const expr = pattern(config, rng);
    if (expr && coreOk(expr, config)) return expr;
  }
  for (let attempt = 0; attempt < 12; attempt++) {
    const expr = pick(rng, PATTERNS)(config, rng);
    if (expr && coreOk(expr, config)) return expr;
  }
  return null;
}

function coreOk(expr: Expr, config: ChainConfig): boolean {
  if (operatorCount(expr) !== 2) return false;
  if (!render(expr).includes('(')) return false;
  return acceptable({ ...expr }, { ...config, opCount: 2 });
}

function has(config: ChainConfig, op: Operator): boolean {
  return config.operators[op];
}

function leaf(config: ChainConfig, rng: Rng): number {
  return randInt(rng, config.min, config.max);
}

function patternAddMul(config: ChainConfig, rng: Rng): Expr | null {
  if (!has(config, '+') || !has(config, '*')) return null;
  const factor = randInt(rng, Math.max(config.min, 0), config.max);
  if (factor === 0) {
    return bin('*', bin('+', num(leaf(config, rng)), num(leaf(config, rng))), num(0));
  }
  const sumCap = Math.floor(MAX_VALUE / factor);
  const aHi = Math.min(config.max, sumCap - config.min);
  if (aHi < config.min) return null;
  const a = randInt(rng, config.min, aHi);
  const bHi = Math.min(config.max, sumCap - a);
  if (bHi < config.min) return null;
  const b = randInt(rng, config.min, bHi);
  return bin('*', bin('+', num(a), num(b)), num(factor));
}

function patternSubMul(config: ChainConfig, rng: Rng): Expr | null {
  if (!has(config, '-') || !has(config, '*')) return null;
  const b = leaf(config, rng);
  const a = randInt(rng, b, config.max);
  if (a < config.min) return null;
  const diff = a - b;
  const room = diff === 0 ? config.max : Math.floor(MAX_VALUE / Math.max(diff, 1));
  const hi = Math.min(config.max, room);
  if (hi < config.min) return null;
  const factor = randInt(rng, config.min, hi);
  return bin('*', bin('-', num(a), num(b)), num(factor));
}

function patternAddDiv(config: ChainConfig, rng: Rng): Expr | null {
  if (!has(config, '+') || !has(config, '/')) return null;
  const divisor = positiveInRange(config, rng);
  if (divisor === null) return null;
  const sumLo = config.min * 2;
  const sumHi = config.max * 2;
  const kMin = Math.max(1, Math.ceil(sumLo / divisor));
  const kMax = Math.floor(sumHi / divisor);
  if (kMin > kMax) return null;
  const sum = randInt(rng, kMin, kMax) * divisor;
  const aLo = Math.max(config.min, sum - config.max);
  const aHi = Math.min(config.max, sum - config.min);
  if (aLo > aHi) return null;
  const a = randInt(rng, aLo, aHi);
  return bin('/', bin('+', num(a), num(sum - a)), num(divisor));
}

function patternSubDiv(config: ChainConfig, rng: Rng): Expr | null {
  if (!has(config, '-') || !has(config, '/')) return null;
  const divisor = positiveInRange(config, rng);
  if (divisor === null) return null;
  const maxDiff = config.max - config.min;
  const kMax = Math.floor(maxDiff / divisor);
  if (kMax < 1) return null;
  const diff = randInt(rng, 1, kMax) * divisor;
  const bHi = config.max - diff;
  if (bHi < config.min) return null;
  const b = randInt(rng, config.min, bHi);
  return bin('/', bin('-', num(b + diff), num(b)), num(divisor));
}

function patternMulAdd(config: ChainConfig, rng: Rng): Expr | null {
  if (!has(config, '*') || !has(config, '+')) return null;
  const left = leaf(config, rng);
  if (left === 0) {
    return bin('*', num(0), bin('+', num(leaf(config, rng)), num(leaf(config, rng))));
  }
  const sumCap = Math.floor(MAX_VALUE / left);
  const bHi = Math.min(config.max, sumCap - config.min);
  if (bHi < config.min) return null;
  const b = randInt(rng, config.min, bHi);
  const cHi = Math.min(config.max, sumCap - b);
  if (cHi < config.min) return null;
  const c = randInt(rng, config.min, cHi);
  return bin('*', num(left), bin('+', num(b), num(c)));
}

function patternMulSub(config: ChainConfig, rng: Rng): Expr | null {
  if (!has(config, '*') || !has(config, '-')) return null;
  const c = leaf(config, rng);
  const b = randInt(rng, c, config.max);
  if (b < config.min) return null;
  const diff = b - c;
  const room = diff === 0 ? config.max : Math.floor(MAX_VALUE / Math.max(diff, 1));
  const hi = Math.min(config.max, room);
  if (hi < config.min) return null;
  return bin('*', num(randInt(rng, config.min, hi)), bin('-', num(b), num(c)));
}

function patternSubAssoc(config: ChainConfig, rng: Rng): Expr | null {
  if (!has(config, '-')) return null;
  const c = leaf(config, rng);
  const b = randInt(rng, c, config.max);
  const inner = b - c;
  const aLo = Math.max(config.min, inner);
  if (aLo > config.max) return null;
  return bin('-', num(randInt(rng, aLo, config.max)), bin('-', num(b), num(c)));
}

function patternAddSubGroup(config: ChainConfig, rng: Rng): Expr | null {
  if (!has(config, '+') || !has(config, '-')) return null;
  const c = leaf(config, rng);
  const b = randInt(rng, c, config.max);
  const a = leaf(config, rng);
  if (a + (b - c) > MAX_VALUE) return null;
  return bin('+', num(a), bin('-', num(b), num(c)));
}

function patternSubAdd(config: ChainConfig, rng: Rng): Expr | null {
  if (!has(config, '-') || !has(config, '+')) return null;
  const b = leaf(config, rng);
  const cHi = Math.min(config.max, config.max - b);
  if (cHi < config.min) return null;
  const c = randInt(rng, config.min, cHi);
  const sum = b + c;
  if (sum > config.max) return null;
  return bin('-', num(randInt(rng, sum, config.max)), bin('+', num(b), num(c)));
}

function patternDivDiv(config: ChainConfig, rng: Rng): Expr | null {
  if (!has(config, '/')) return null;
  const cLo = Math.max(config.min, 1);
  if (cLo > config.max) return null;
  const c = randInt(rng, cLo, config.max);
  const qMax = Math.floor(config.max / c);
  const qMin = Math.max(1, Math.ceil(config.min / c));
  if (qMin > qMax) return null;
  const q = randInt(rng, qMin, qMax);
  const b = q * c;
  const kMax = Math.floor(config.max / q);
  const kMin = Math.max(1, Math.ceil(config.min / q));
  if (kMin > kMax) return null;
  const a = randInt(rng, kMin, kMax) * q;
  return bin('/', num(a), bin('/', num(b), num(c)));
}

function patternDivMul(config: ChainConfig, rng: Rng): Expr | null {
  if (!has(config, '/') || !has(config, '*')) return null;
  const b = positiveInRange(config, rng);
  const c = positiveInRange(config, rng);
  if (b === null || c === null) return null;
  const product = b * c;
  if (product > config.max || product < 1) return null;
  const kMax = Math.floor(config.max / product);
  if (kMax < 1) return null;
  const kMin = Math.max(1, Math.ceil(config.min / product));
  if (kMin > kMax) return null;
  const a = randInt(rng, kMin, kMax) * product;
  return bin('/', num(a), bin('*', num(b), num(c)));
}

function positiveInRange(config: ChainConfig, rng: Rng): number | null {
  const lo = Math.max(config.min, 1);
  if (lo > config.max) return null;
  const prefer = Math.max(lo, 2);
  if (prefer <= config.max) return randInt(rng, prefer, config.max);
  return randInt(rng, lo, config.max);
}
