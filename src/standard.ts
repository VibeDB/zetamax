import { randInt } from './rng';
import type { Rng } from './rng';
import type { Operation, RangePair, StandardConfig } from './types';
import { OPERATIONS } from './types';

export interface StandardProblem {
  prompt: string;
  answer: number;
  operation: Operation;
}

export const SYMBOL: Record<Operation, string> = {
  add: '+',
  sub: '−',
  mul: '×',
  div: '÷',
};

function rangeOf(config: StandardConfig, operation: Operation): RangePair {
  return config.ranges[operation];
}

/**
 * One Zetamac-style problem.
 * Subtraction is the inverse of an addition in the subtraction ranges, so the
 * answer is never negative. Division is the inverse of a multiplication in the
 * division ranges, so the answer is always a whole number.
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
  const minuend = left + right;
  const subtractLeft = rng() < 0.5;
  if (subtractLeft) {
    return {
      prompt: `${minuend} ${SYMBOL.sub} ${left}`,
      answer: right,
      operation: 'sub',
    };
  }
  return {
    prompt: `${minuend} ${SYMBOL.sub} ${right}`,
    answer: left,
    operation: 'sub',
  };
}

function division(range: RangePair, rng: Rng): StandardProblem {
  let left = randInt(rng, range.leftMin, range.leftMax);
  let right = randInt(rng, range.rightMin, range.rightMax);
  for (let attempt = 0; attempt < 20 && left === 0 && right === 0; attempt++) {
    left = randInt(rng, range.leftMin, range.leftMax);
    right = randInt(rng, range.rightMin, range.rightMax);
  }
  if (left === 0 && right === 0) {
    if (range.leftMax > 0) left = Math.max(1, range.leftMin);
    else if (range.rightMax > 0) right = Math.max(1, range.rightMin);
    else throw new Error('Division range is only zero');
  }

  const divideByLeft = left !== 0 && (right === 0 || rng() < 0.5);
  if (divideByLeft) {
    return {
      prompt: `${left * right} ${SYMBOL.div} ${left}`,
      answer: right,
      operation: 'div',
    };
  }
  return {
    prompt: `${left * right} ${SYMBOL.div} ${right}`,
    answer: left,
    operation: 'div',
  };
}
