import { describe, expect, it } from 'vitest';
import { generateChain, evalExpr } from '../src/chain';
import type { Expr } from '../src/chain';
import { evaluate } from '../src/evaluate';
import { mulberry32 } from '../src/rng';
import type { ChainConfig } from '../src/types';

function chain(patch: Partial<ChainConfig> = {}): ChainConfig {
  return {
    opCount: 2,
    min: 2,
    max: 30,
    parentheses: false,
    operators: { '+': true, '-': true, '*': true, '/': true },
    ...patch,
  };
}

function walk(expr: Expr): { value: number; nodes: number[]; leaves: number[]; ops: number } {
  if (expr.type === 'num') {
    return { value: expr.value, nodes: [expr.value], leaves: [expr.value], ops: 0 };
  }
  const left = walk(expr.left);
  const right = walk(expr.right);
  let value: number;
  if (expr.op === '+') value = left.value + right.value;
  else if (expr.op === '-') value = left.value - right.value;
  else if (expr.op === '*') value = left.value * right.value;
  else {
    if (right.value === 0 || left.value % right.value !== 0) {
      throw new Error('non-integer division in tree');
    }
    value = left.value / right.value;
  }
  return {
    value,
    nodes: [...left.nodes, ...right.nodes, value],
    leaves: [...left.leaves, ...right.leaves],
    ops: 1 + left.ops + right.ops,
  };
}

function expectWellFormed(config: ChainConfig, seeds = 40): void {
  for (let seed = 1; seed <= seeds; seed++) {
    const problem = generateChain(config, mulberry32(seed));
    const tree = walk(problem.expr);
    expect(tree.ops).toBe(config.opCount);
    expect(tree.value).toBe(problem.answer);
    expect(evaluate(problem.canonical)).toBe(problem.answer);
    expect(evaluate(problem.prompt)).toBe(problem.answer);
    expect(evalExpr(problem.expr)).toBe(problem.answer);
    expect(Number.isInteger(problem.answer)).toBe(true);
    for (const value of tree.nodes) {
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
    }
    for (const leaf of tree.leaves) {
      expect(leaf).toBeGreaterThanOrEqual(config.min);
      expect(leaf).toBeLessThanOrEqual(config.max);
    }
    if (config.parentheses && canGroup(config)) {
      expect(problem.canonical.includes('(')).toBe(true);
    } else {
      expect(problem.canonical.includes('(')).toBe(false);
    }
  }
}

function canGroup(config: ChainConfig): boolean {
  const ops = Object.entries(config.operators)
    .filter(([, on]) => on)
    .map(([op]) => op);
  const low = ops.some((op) => op === '+' || op === '-');
  const high = ops.some((op) => op === '*' || op === '/');
  return (low && high) || ops.includes('-') || ops.includes('/');
}

describe('evaluate', () => {
  it('follows order of operations and parentheses', () => {
    expect(evaluate('47 + 38 * 2')).toBe(123);
    expect(evaluate('(125 - 48) / 7')).toBe(11);
    expect(evaluate('10 - 3 - 2')).toBe(5);
    expect(evaluate('10 - (3 - 2)')).toBe(9);
    expect(evaluate('8 / 4 / 2')).toBe(1);
    expect(evaluate('8 / (4 / 2)')).toBe(4);
    expect(evaluate('2 * 3 + 4 * 5')).toBe(26);
    expect(evaluate('(2 + 3) * (4 + 5)')).toBe(45);
    expect(evaluate('100 - 40 / 5')).toBe(92);
    expect(evaluate('(100 - 40) / 5')).toBe(12);
    expect(evaluate('2+3*4')).toBe(14);
    expect(evaluate('(2+3)*4')).toBe(20);
    expect(evaluate('47 + 38 × 2')).toBe(123);
    expect(evaluate('(125 − 48) ÷ 7')).toBe(11);
  });

  it('rejects division that is not a whole number', () => {
    expect(() => evaluate('5 / 2')).toThrow(/division/i);
    expect(() => evaluate('4 / 0')).toThrow(/division/i);
    expect(() => evaluate('(8 / 2')).toThrow();
    expect(() => evaluate('8 / 2)')).toThrow();
  });
});

describe('generateChain', () => {
  it('is deterministic for a seed', () => {
    const config = chain({ parentheses: true, opCount: 3 });
    const first = generateChain(config, mulberry32(7));
    const second = generateChain(config, mulberry32(7));
    expect(first.canonical).toBe(second.canonical);
    expect(first.answer).toBe(second.answer);
  });

  it('builds plain expressions with whole-number steps', () => {
    expectWellFormed(chain({ parentheses: false, opCount: 2 }));
    expectWellFormed(chain({ parentheses: false, opCount: 3, max: 40 }));
    expectWellFormed(chain({ parentheses: false, opCount: 4, max: 20 }));
  });

  it('builds parenthesized expressions with whole-number steps', () => {
    expectWellFormed(chain({ parentheses: true, opCount: 2 }));
    expectWellFormed(chain({ parentheses: true, opCount: 3, min: 2, max: 40 }));
    expectWellFormed(chain({ parentheses: true, opCount: 4, min: 2, max: 20 }));
  });

  it('respects the enabled operators and operand range', () => {
    expectWellFormed(
      chain({
        parentheses: false,
        opCount: 4,
        min: 5,
        max: 25,
        operators: { '+': true, '-': false, '*': false, '/': false },
      }),
    );
    expectWellFormed(
      chain({
        parentheses: true,
        opCount: 3,
        min: 2,
        max: 40,
        operators: { '+': false, '-': true, '*': false, '/': false },
      }),
    );
    expectWellFormed(
      chain({
        parentheses: false,
        opCount: 3,
        min: 2,
        max: 12,
        operators: { '+': false, '-': false, '*': true, '/': false },
      }),
    );
    expectWellFormed(
      chain({
        parentheses: true,
        opCount: 2,
        min: 2,
        max: 12,
        operators: { '+': false, '-': false, '*': false, '/': true },
      }),
      25,
    );
    expectWellFormed(
      chain({
        parentheses: true,
        opCount: 2,
        min: 2,
        max: 50,
        operators: { '+': true, '-': false, '*': true, '/': false },
      }),
    );
  });

  it('rejects a chain with no operators', () => {
    const config = chain({ operators: { '+': false, '-': false, '*': false, '/': false } });
    expect(() => generateChain(config, mulberry32(1))).toThrow(/No operators/);
  });
});
