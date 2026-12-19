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
  expect(inRange(subtrahend, range.leftMin, range.leftMax)).toBe(true);
  expect(inRange(problem.answer, range.rightMin, range.rightMax)).toBe(true);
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
  expect(inRange(divisor, Math.max(range.leftMin, 1), range.leftMax)).toBe(true);
  expect(inRange(problem.answer, range.rightMin, range.rightMax)).toBe(true);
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

  it('subtracts the left range and keeps the right range as the answer', () => {
    const range: RangePair = { leftMin: 4, leftMax: 9, rightMin: 20, rightMax: 30 };
    const ranges = config().ranges;
    ranges.sub = range;
    const setup = config({ enabled: { add: false, sub: true, mul: false, div: false }, ranges });
    const low = generateStandard(setup, scripted([0, 0]));
    expect(low.prompt).toBe(`24 ${SYMBOL.sub} 4`);
    expect(low.answer).toBe(20);
    const high = generateStandard(setup, scripted([0.999999999, 0.999999999]));
    expect(high.prompt).toBe(`39 ${SYMBOL.sub} 9`);
    expect(high.answer).toBe(30);
    for (let seed = 1; seed <= 150; seed++) {
      assertSubtraction(generateStandard(setup, mulberry32(seed)), range);
    }
  });

  it('always divides by the left range and keeps the right range as the quotient', () => {
    const range: RangePair = { leftMin: 2, leftMax: 12, rightMin: 2, rightMax: 100 };
    const ranges = config().ranges;
    ranges.div = range;
    const setup = config({ enabled: { add: false, sub: false, mul: false, div: true }, ranges });
    const low = generateStandard(setup, scripted([0, 0]));
    expect(low.prompt).toBe(`4 ${SYMBOL.div} 2`);
    expect(low.answer).toBe(2);
    const high = generateStandard(setup, scripted([0.999999999, 0.999999999]));
    expect(high.prompt).toBe(`1200 ${SYMBOL.div} 12`);
    expect(high.answer).toBe(100);

    const skewed: RangePair = { leftMin: 2, leftMax: 3, rightMin: 10, rightMax: 12 };
    ranges.div = skewed;
    const skewedSetup = config({ enabled: { add: false, sub: false, mul: false, div: true }, ranges });
    expect(generateStandard(skewedSetup, scripted([0, 0])).prompt).toBe(`20 ${SYMBOL.div} 2`);
    expect(generateStandard(skewedSetup, scripted([0, 0])).answer).toBe(10);
    expect(generateStandard(skewedSetup, scripted([0.999999999, 0.999999999])).prompt).toBe(
      `36 ${SYMBOL.div} 3`,
    );
    expect(generateStandard(skewedSetup, scripted([0.999999999, 0.999999999])).answer).toBe(12);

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

    const zeroDivisor = config({
      enabled: { add: false, sub: false, mul: false, div: true },
      ranges: {
        ...config().ranges,
        div: { leftMin: 0, leftMax: 0, rightMin: 2, rightMax: 100 },
      },
    });
    expect(() => generateStandard(zeroDivisor, mulberry32(1))).toThrow(/only zero/);
  });

  it('keeps Zetamac division on a 2–12 divisor and a 2–100 quotient', () => {
    const setup = defaultSettings().standard;
    for (let seed = 1; seed <= 400; seed++) {
      const problem = generateStandard(
        { ...setup, enabled: { add: false, sub: false, mul: false, div: true } },
        mulberry32(seed),
      );
      assertDivision(problem, setup.ranges.div);
      const match = new RegExp(`^(\\d+) ${SYMBOL.div} (\\d+)$`).exec(problem.prompt);
      const divisor = Number(match?.[2]);
      expect(divisor).toBeGreaterThanOrEqual(2);
      expect(divisor).toBeLessThanOrEqual(12);
      expect(problem.answer).toBeGreaterThanOrEqual(2);
      expect(problem.answer).toBeLessThanOrEqual(100);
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
