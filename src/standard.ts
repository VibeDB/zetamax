import { randInt } from './rng';
import type { Rng } from './rng';
import type { Operation, Operator, RangePair, StandardConfig } from './types';
import { OPERATIONS } from './types';

export interface StandardProblem {
  prompt: string;
  answer: number;
  operation: Operation;
}

export const OPERATOR_GLYPH: Record<Operator, string> = {
  '+': '+',
  '-': '−',
  '*': '×',
  '/': '÷',
};

export const SYMBOL: Record<Operation, string> = {
  add: OPERATOR_GLYPH['+'],
  sub: OPERATOR_GLYPH['-'],
  mul: OPERATOR_GLYPH['*'],
  div: OPERATOR_GLYPH['/'],
};

function rangeOf(config: StandardConfig, operation: Operation): RangePair {
  return config.ranges[operation];
}

/**
 * One Zetamac-style problem.
 * Subtraction is (left + right) − left, so the answer is the right-range value
 * and is never negative. Division is (left × right) ÷ left, so the divisor is
 * the left-range value and the answer is always a whole-number quotient.
 */
export function generateStandard(config: StandardConfig, rng: Rng): StandardProblem {
  const enabled = OPERATIONS.filter((operation) => config.enabled[operation]);
  if (enabled.length === 0) {
    throw new Error('No operations enabled');
  }
  const operation = enabled.length === 1 ? enabled[0] : enabled[randInt(rng, 0, enabled.length - 1)];
  const range = rangeOf(config, operation);
  if (operation === 'add') return addition(range, rng);
  if (operation === 'sub') return subtraction(range, rng);
  if (operation === 'mul') return multiplication(range, rng);
  return division(range, rng);
}

function addition(range: RangePair, rng: Rng): StandardProblem {
  const left = randInt(rng, range.leftMin, range.leftMax);
  const right = randInt(rng, range.rightMin, range.rightMax);
  return {
    prompt: `${left} ${SYMBOL.add} ${right}`,
    answer: left + right,
    operation: 'add',
  };
}

function multiplication(range: RangePair, rng: Rng): StandardProblem {
  const left = randInt(rng, range.leftMin, range.leftMax);
  const right = randInt(rng, range.rightMin, range.rightMax);
  return {
    prompt: `${left} ${SYMBOL.mul} ${right}`,
    answer: left * right,
    operation: 'mul',
  };
}

function subtraction(range: RangePair, rng: Rng): StandardProblem {
  const left = randInt(rng, range.leftMin, range.leftMax);
  const right = randInt(rng, range.rightMin, range.rightMax);
  return {
    prompt: `${left + right} ${SYMBOL.sub} ${left}`,
    answer: right,
    operation: 'sub',
  };
}

function division(range: RangePair, rng: Rng): StandardProblem {
  const divisorMin = Math.max(range.leftMin, 1);
  if (divisorMin > range.leftMax) {
    throw new Error('Division range is only zero');
  }
  const divisor = randInt(rng, divisorMin, range.leftMax);
  const quotient = randInt(rng, range.rightMin, range.rightMax);
  return {
    prompt: `${divisor * quotient} ${SYMBOL.div} ${divisor}`,
    answer: quotient,
    operation: 'div',
  };
}
