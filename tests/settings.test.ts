import { describe, expect, it } from 'vitest';
import { cloneSettings, defaultSettings, PRESETS, settingsError } from '../src/settings';

describe('presets', () => {
  it('uses Zetamac ranges with the left value as divisor and subtrahend', () => {
    const zetamac = PRESETS.find((preset) => preset.id === 'zetamac');
    expect(zetamac?.settings.durationSec).toBe(120);
    expect(zetamac?.settings.standard.ranges.add).toEqual({
      leftMin: 2,
      leftMax: 100,
      rightMin: 2,
      rightMax: 100,
    });
    expect(zetamac?.settings.standard.ranges.sub).toEqual({
      leftMin: 2,
      leftMax: 100,
      rightMin: 2,
      rightMax: 100,
    });
    expect(zetamac?.settings.standard.ranges.mul).toEqual({
      leftMin: 2,
      leftMax: 12,
      rightMin: 2,
      rightMax: 100,
    });
    expect(zetamac?.settings.standard.ranges.div).toEqual({
      leftMin: 2,
      leftMax: 12,
      rightMin: 2,
      rightMax: 100,
    });
  });

  it('divides three-by-two problems by the two-digit factor', () => {
    const preset = PRESETS.find((item) => item.id === 'three-by-two');
    expect(preset?.settings.standard.ranges.mul).toEqual({
      leftMin: 100,
      leftMax: 999,
      rightMin: 10,
      rightMax: 99,
    });
    expect(preset?.settings.standard.ranges.div).toEqual({
      leftMin: 10,
      leftMax: 99,
      rightMin: 100,
      rightMax: 999,
    });
  });
});

describe('settingsError', () => {
  it('rejects a division divisor range of only zero', () => {
    const settings = cloneSettings(defaultSettings());
    settings.standard.enabled = { add: false, sub: false, mul: false, div: true };
    settings.standard.ranges.div = { leftMin: 0, leftMax: 0, rightMin: 2, rightMax: 100 };
    expect(settingsError(settings)).toBe('Division needs a non-zero divisor.');
  });

  it('allows a divisor range that includes zero beside a positive value', () => {
    const settings = cloneSettings(defaultSettings());
    settings.standard.enabled = { add: false, sub: false, mul: false, div: true };
    settings.standard.ranges.div = { leftMin: 0, leftMax: 6, rightMin: 0, rightMax: 6 };
    expect(settingsError(settings)).toBeNull();
  });
});
