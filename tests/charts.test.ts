import { describe, expect, it } from 'vitest';
import { spreadChartX } from '../src/charts';

describe('spreadChartX', () => {
  it('leaves already separated points alone', () => {
    expect(spreadChartX([0, 40, 80], 0, 100)).toEqual([0, 40, 80]);
  });

  it('fans out collapsed chunk points so a long session stays readable', () => {
    expect(spreadChartX([50, 50, 50], 0, 200)).toEqual([50, 66, 82]);
  });

  it('shifts a spread cluster left when it would run past the axis', () => {
    expect(spreadChartX([190, 190, 190], 0, 200)).toEqual([168, 184, 200]);
  });
});
