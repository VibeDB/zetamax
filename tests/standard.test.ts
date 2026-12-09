import { describe, expect, it } from 'vitest';
import { mulberry32, randInt } from '../src/rng';
import type { Rng } from '../src/rng';
import { generateStandard, SYMBOL } from '../src/standard';
import type { StandardProblem } from '../src/standard';
import type { RangePair, StandardConfig } from '../src/types';
import { defaultSettings } from '../src/settings';

function scripted(values: number[]): Rng {
  let index = 0;
  return () => {
    const value = values[Math.min(index, values.length - 1)] ?? 0;
    index += 1;
    return value;
  };
}

function config(patch: Partial<StandardConfig> = {}): StandardConfig {
  const base = structuredClone(defaultSettings().standard);
  return {
    enabled: patch.enabled ?? base.enabled,
    ranges: patch.ranges ?? base.ranges,
  };
}

function inRange(value: number, min: number, max: number): boolean {
  return value >= min && value <= max;
}

function assertSubtraction(problem: StandardProblem, range: RangePair): void {
  const match = new RegExp(`^(\\d+) ${SYMBOL.sub} (\\d+)$`).exec(problem.prompt);
  expect(match).not.toBeNull();
  const minuend = Number(match?.[1]);
  const subtrahend = Number(match?.[2]);
  expect(problem.answer).toBe(minuend - subtrahend);
  expect(problem.answer).toBeGreaterThanOrEqual(0);
  expect(Number.isInteger(problem.answer)).toBe(true);
  const matchesRanges =
    (inRange(subtrahend, range.leftMin, range.leftMax) &&
      inRange(problem.answer, range.rightMin, range.rightMax)) ||
    (inRange(subtrahend, range.rightMin, range.rightMax) &&
      inRange(problem.answer, range.leftMin, range.leftMax));
  expect(matchesRanges).toBe(true);
  expect(minuend).toBe(subtrahend + problem.answer);
}

function assertDivision(problem: StandardProblem, range: RangePair): void {
  const match = new RegExp(`^(\\d+) ${SYMBOL.div} (\\d+)$`).exec(problem.prompt);
  expect(match).not.toBeNull();
  const dividend = Number(match?.[1]);
  const divisor = Number(match?.[2]);
  expect(divisor).not.toBe(0);
  expect(dividend % divisor).toBe(0);
  expect(problem.answer).toBe(dividend / divisor);
  expect(Number.isInteger(problem.answer)).toBe(true);
  const matchesRanges =
    (inRange(divisor, range.leftMin, range.leftMax) &&
      inRange(problem.answer, range.rightMin, range.rightMax)) ||
    (inRange(divisor, range.rightMin, range.rightMax) &&
      inRange(problem.answer, range.leftMin, range.leftMax));
  expect(matchesRanges).toBe(true);
  expect(dividend).toBe(divisor * problem.answer);
}

describe('randInt', () => {
  it('hits both ends of the range', () => {
    expect(randInt(() => 0, 2, 100)).toBe(2);
    expect(randInt(() => 0.999999999, 2, 100)).toBe(100);
    expect(randInt(() => 0, 5, 5)).toBe(5);
  });
});

describe('generateStandard', () => {
  it('keeps addition operands inside their ranges', () => {
    const ranges = config().ranges;
    ranges.add = { leftMin: 2, leftMax: 5, rightMin: 50, rightMax: 60 };
    const setup = config({ enabled: { add: true, sub: false, mul: false, div: false }, ranges });
    for (let seed = 1; seed <= 100; seed++) {
      const problem = generateStandard(setup, mulberry32(seed));
      const match = /^(\d+) \+ (\d+)$/.exec(problem.prompt);
      expect(match).not.toBeNull();
      const left = Number(match?.[1]);
      const right = Number(match?.[2]);
      expect(left).toBeGreaterThanOrEqual(2);
      expect(left).toBeLessThanOrEqual(5);
      expect(right).toBeGreaterThanOrEqual(50);
      expect(right).toBeLessThanOrEqual(60);
      expect(problem.answer).toBe(left + right);
    }
  });

  it('hits the configured addition endpoints', () => {
    const ranges = config().ranges;
    ranges.add = { leftMin: 2, leftMax: 100, rightMin: 3, rightMax: 90 };
    const setup = config({ enabled: { add: true, sub: false, mul: false, div: false }, ranges });
    const low = generateStandard(setup, scripted([0, 0]));
    expect(low.prompt).toBe('2 + 3');
    expect(low.answer).toBe(5);
    const high = generateStandard(setup, scripted([0.999999999, 0.999999999]));
    expect(high.prompt).toBe('100 + 90');
    expect(high.answer).toBe(190);
  });

  it('keeps multiplication operands inside their ranges', () => {
    const ranges = config().ranges;
    ranges.mul = { leftMin: 2, leftMax: 12, rightMin: 2, rightMax: 100 };
    const setup = config({ enabled: { add: false, sub: false, mul: true, div: false }, ranges });
    for (let seed = 1; seed <= 100; seed++) {
      const problem = generateStandard(setup, mulberry32(seed));
      const match = new RegExp(`^(\\d+) ${SYMBOL.mul} (\\d+)$`).exec(problem.prompt);
      expect(match).not.toBeNull();
      const left = Number(match?.[1]);
      const right = Number(match?.[2]);
      expect(left).toBeGreaterThanOrEqual(2);
      expect(left).toBeLessThanOrEqual(12);
      expect(right).toBeGreaterThanOrEqual(2);
      expect(right).toBeLessThanOrEqual(100);
      expect(problem.answer).toBe(left * right);
    }
  });

  it('builds non-negative subtraction as the inverse of the configured ranges', () => {
    const range: RangePair = { leftMin: 4, leftMax: 9, rightMin: 20, rightMax: 30 };
    const ranges = config().ranges;
    ranges.sub = range;
    const setup = config({ enabled: { add: false, sub: true, mul: false, div: false }, ranges });
    const subtractLeft = generateStandard(setup, scripted([0, 0, 0]));
    expect(subtractLeft.prompt).toBe(`24 ${SYMBOL.sub} 4`);
    expect(subtractLeft.answer).toBe(20);
    const subtractRight = generateStandard(setup, scripted([0, 0, 0.9]));
    expect(subtractRight.prompt).toBe(`24 ${SYMBOL.sub} 20`);
    expect(subtractRight.answer).toBe(4);
    for (let seed = 1; seed <= 150; seed++) {
      assertSubtraction(generateStandard(setup, mulberry32(seed)), range);
    }
  });

  it('builds division as an exact inverse and never divides by zero', () => {
    const range: RangePair = { leftMin: 2, leftMax: 12, rightMin: 2, rightMax: 100 };
    const ranges = config().ranges;
    ranges.div = range;
    const setup = config({ enabled: { add: false, sub: false, mul: false, div: true }, ranges });
    const byLeft = generateStandard(setup, scripted([0, 0, 0]));
    expect(byLeft.prompt).toBe(`4 ${SYMBOL.div} 2`);
    expect(byLeft.answer).toBe(2);
    const byRight = generateStandard(setup, scripted([0, 0, 0.9]));
    expect(byRight.prompt).toBe(`4 ${SYMBOL.div} 2`);
    expect(byRight.answer).toBe(2);

    const skewed: RangePair = { leftMin: 2, leftMax: 3, rightMin: 10, rightMax: 12 };
    ranges.div = skewed;
    const skewedSetup = config({ enabled: { add: false, sub: false, mul: false, div: true }, ranges });
    expect(generateStandard(skewedSetup, scripted([0, 0, 0])).prompt).toBe(`20 ${SYMBOL.div} 2`);
    expect(generateStandard(skewedSetup, scripted([0, 0, 0.9])).prompt).toBe(`20 ${SYMBOL.div} 10`);

    for (let seed = 1; seed <= 150; seed++) {
      assertDivision(generateStandard(skewedSetup, mulberry32(seed)), skewed);
    }

    const zeros = config({
      enabled: { add: false, sub: false, mul: false, div: true },
      ranges: {
        ...config().ranges,
        div: { leftMin: 0, leftMax: 6, rightMin: 0, rightMax: 6 },
      },
    });
    for (let seed = 1; seed <= 80; seed++) {
      assertDivision(generateStandard(zeros, mulberry32(seed)), zeros.ranges.div);
    }
  });

  it('uses only the operations that are enabled', () => {
    const only = config({ enabled: { add: false, sub: true, mul: false, div: false } });
    for (let seed = 1; seed <= 30; seed++) {
      expect(generateStandard(only, mulberry32(seed)).operation).toBe('sub');
    }

    const all = config();
    const seen = new Set<string>();
    for (let seed = 1; seed <= 200; seed++) {
      const problem = generateStandard(all, mulberry32(seed));
      seen.add(problem.operation);
      expect(problem.answer).toBeGreaterThanOrEqual(0);
      expect(Number.isInteger(problem.answer)).toBe(true);
    }
    expect([...seen].sort()).toEqual(['add', 'div', 'mul', 'sub']);
  });

  it('rejects a session with nothing enabled', () => {
    const setup = config({ enabled: { add: false, sub: false, mul: false, div: false } });
    expect(() => generateStandard(setup, mulberry32(1))).toThrow(/No operations/);
  });
});
