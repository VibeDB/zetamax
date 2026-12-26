import { describe, expect, it } from 'vitest';
import {
  cloneSettings,
  combinationLabel,
  countInHistoryEnabled,
  defaultSettings,
  drillSettingsJson,
  loadSettings,
  matchingPreset,
  PRESETS,
  saveSettings,
  SETTINGS_KEY,
  settingsError,
} from '../src/settings';
import { memory } from './memory';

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

describe('combinationLabel', () => {
  it('keeps the preset name for a default 2-minute run and adds duration on other session rows', () => {
    expect(combinationLabel(defaultSettings())).toBe('Zetamac');
    expect(combinationLabel({ ...defaultSettings(), durationSec: 60 })).toBe('Zetamac · 60s');
    expect(combinationLabel({ ...defaultSettings(), durationSec: null })).toBe('Zetamac · ∞');
  });

  it('omits duration when labeling a history series', () => {
    expect(combinationLabel(defaultSettings(), false)).toBe('Zetamac');
    expect(combinationLabel({ ...defaultSettings(), durationSec: 30 }, false)).toBe('Zetamac');
    expect(combinationLabel({ ...defaultSettings(), durationSec: null }, false)).toBe('Zetamac');
    expect(combinationLabel({ ...defaultSettings(), adaptive: true })).toBe('Zetamac · adaptive');
    expect(combinationLabel({ ...defaultSettings(), durationSec: 60, adaptive: true })).toBe('Zetamac · 60s · adaptive');
    expect(combinationLabel({ ...defaultSettings(), adaptive: true }, false)).toBe('Zetamac · adaptive');
    const custom = cloneSettings(defaultSettings());
    custom.durationSec = 60;
    custom.standard.enabled.mul = false;
    custom.standard.enabled.div = false;
    expect(combinationLabel(custom, false)).not.toMatch(/60s|∞/);
    expect(combinationLabel(custom)).toContain('60s');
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

  it('ignores a hidden invalid chain range while Standard mode is selected', () => {
    const settings = cloneSettings(defaultSettings());
    settings.mode = 'standard';
    settings.chain.opCount = 9;
    settings.chain.min = 40;
    settings.chain.max = 2;
    expect(settingsError(settings)).toBeNull();
  });

  it('still rejects an invalid chain range in Chains mode', () => {
    const settings = cloneSettings(defaultSettings());
    settings.mode = 'chain';
    settings.chain.min = 40;
    settings.chain.max = 2;
    expect(settingsError(settings)).toBe('Operand range must be whole numbers from 0 to 99999.');
  });
});

describe('adaptive setting compatibility', () => {
  it('defaults a missing adaptive flag to off and keeps the saved ranges', () => {
    const saved = defaultSettings();
    const legacy = {
      mode: saved.mode,
      durationSec: saved.durationSec,
      standard: saved.standard,
      chain: saved.chain,
    };
    const store = memory({ [SETTINGS_KEY]: JSON.stringify(legacy) });
    const loaded = loadSettings(store);
    expect(loaded.adaptive).toBe(false);
    expect(loaded.standard.ranges.add).toEqual(saved.standard.ranges.add);
    expect(loaded.durationSec).toBe(120);
  });

  it('keeps the preset match when only adaptive weighting changes', () => {
    expect(matchingPreset({ ...defaultSettings(), adaptive: true })?.id).toBe('zetamac');
    expect(defaultSettings().adaptive).toBe(false);
  });
});

describe('count in History setting', () => {
  it('defaults to counting, including when an older save has no field', () => {
    expect(defaultSettings().countInHistory).toBe(true);
    expect(countInHistoryEnabled({})).toBe(true);
    expect(countInHistoryEnabled({ countInHistory: true })).toBe(true);
    expect(countInHistoryEnabled({ countInHistory: false })).toBe(false);

    const saved = defaultSettings();
    const legacy = {
      mode: saved.mode,
      durationSec: saved.durationSec,
      adaptive: saved.adaptive,
      standard: saved.standard,
      chain: saved.chain,
    };
    const store = memory({ [SETTINGS_KEY]: JSON.stringify(legacy) });
    const loaded = loadSettings(store);
    expect(loaded.countInHistory).toBe(true);
    expect(loaded.standard.ranges.add).toEqual(saved.standard.ranges.add);
  });

  it('persists an unchecked box and still matches the preset', () => {
    const store = memory();
    const settings = { ...defaultSettings(), countInHistory: false };
    saveSettings(store, settings);
    expect(loadSettings(store).countInHistory).toBe(false);
    expect(matchingPreset(settings)?.id).toBe('zetamac');
    expect(matchingPreset({ ...defaultSettings(), countInHistory: false })?.id).toBe('zetamac');
  });

  it('does not split a history series when counting is turned off', () => {
    const counted = defaultSettings();
    const skipped = { ...defaultSettings(), countInHistory: false };
    expect(drillSettingsJson(skipped)).toBe(drillSettingsJson(counted));
    expect(combinationLabel(skipped, false)).toBe(combinationLabel(counted, false));
  });
});
