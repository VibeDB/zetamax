import { durationChoice } from './duration';
import type { ChainConfig, Operation, Operator, RangePair, Settings, StandardConfig } from './types';
import { OPERATIONS, OPERATORS } from './types';

export const SETTINGS_KEY = 'zetamax.settings.v1';

export interface Preset {
  id: string;
  name: string;
  settings: Settings;
}

const zetamacStandard = (): StandardConfig => ({
  enabled: { add: true, sub: true, mul: true, div: true },
  ranges: {
    add: pair(2, 100, 2, 100),
    sub: pair(2, 100, 2, 100),
    mul: pair(2, 12, 2, 100),
    div: pair(2, 12, 2, 100),
  },
});

const easyChain = (): ChainConfig => ({
  opCount: 2,
  min: 2,
  max: 20,
  parentheses: false,
  operators: { '+': true, '-': true, '*': true, '/': true },
});

function pair(leftMin: number, leftMax: number, rightMin: number, rightMax: number): RangePair {
  return { leftMin, leftMax, rightMin, rightMax };
}

function standardSettings(standard: StandardConfig, durationSec = 120): Settings {
  return {
    mode: 'standard',
    durationSec,
    adaptive: false,
    countInHistory: true,
    standard,
    chain: easyChain(),
  };
}

export const PRESETS: Preset[] = [
  {
    id: 'zetamac',
    name: 'Zetamac',
    settings: standardSettings(zetamacStandard()),
  },
  {
    id: 'four-digit',
    name: 'Four-digit ±',
    settings: standardSettings({
      enabled: { add: true, sub: true, mul: false, div: false },
      ranges: {
        add: pair(1000, 9999, 1000, 9999),
        sub: pair(1000, 9999, 1000, 9999),
        mul: pair(2, 12, 2, 100),
        div: pair(2, 12, 2, 100),
      },
    }),
  },
  {
    id: 'three-by-two',
    name: 'Three-by-two ×',
    settings: standardSettings({
      enabled: { add: false, sub: false, mul: true, div: true },
      ranges: {
        add: pair(2, 100, 2, 100),
        sub: pair(2, 100, 2, 100),
        mul: pair(100, 999, 10, 99),
        div: pair(10, 99, 100, 999),
      },
    }),
  },
  {
    id: 'pilot',
    name: 'Pilot mix',
    settings: standardSettings({
      enabled: { add: true, sub: true, mul: true, div: true },
      ranges: {
        add: pair(100, 999, 100, 999),
        sub: pair(100, 999, 100, 999),
        mul: pair(11, 30, 11, 99),
        div: pair(11, 30, 11, 99),
      },
    }),
  },
  {
    id: 'chains',
    name: 'Chains',
    settings: {
      mode: 'chain',
      durationSec: 120,
      adaptive: false,
      countInHistory: true,
      standard: zetamacStandard(),
      chain: easyChain(),
    },
  },
  {
    id: 'hard-chains',
    name: 'Hard chains',
    settings: {
      mode: 'chain',
      durationSec: 120,
      adaptive: false,
      countInHistory: true,
      standard: zetamacStandard(),
      chain: {
        opCount: 3,
        min: 2,
        max: 50,
        parentheses: true,
        operators: { '+': true, '-': true, '*': true, '/': true },
      },
    },
  },
];

export function defaultSettings(): Settings {
  return cloneSettings(PRESETS[0]!.settings);
}

export function cloneSettings(settings: Settings): Settings {
  return structuredClone(settings);
}

export function adaptiveEnabled(settings: { adaptive?: boolean }): boolean {
  return settings.adaptive === true;
}

export function countInHistoryEnabled(settings: { countInHistory?: boolean }): boolean {
  return settings.countInHistory !== false;
}

export function normalizeSettings(settings: Settings): Settings {
  const normalized = cloneSettings(settings);
  normalized.durationSec = durationChoice(settings.durationSec);
  normalized.adaptive = adaptiveEnabled(settings);
  normalized.countInHistory = countInHistoryEnabled(settings);
  return normalized;
}

export function stableSettingsJson(settings: Settings): string {
  return `${settings.mode}|${settings.durationSec ?? 'inf'}|${adaptiveEnabled(settings) ? 1 : 0}|${settingsBody(settings)}`;
}

/** Same drill identity as `stableSettingsJson`, ignoring duration so mixed lengths can share a series. */
export function drillSettingsJson(settings: Settings): string {
  return `${settings.mode}|${adaptiveEnabled(settings) ? 1 : 0}|${settingsBody(settings)}`;
}

function settingsBody(settings: Settings): string {
  const standard = OPERATIONS.map((op) => {
    const range = settings.standard.ranges[op];
    return [
      op,
      settings.standard.enabled[op] ? 1 : 0,
      range.leftMin,
      range.leftMax,
      range.rightMin,
      range.rightMax,
    ].join(',');
  }).join(';');
  const operators = OPERATORS.map((op) => `${op}${settings.chain.operators[op] ? 1 : 0}`).join('');
  const chain = [
    settings.chain.opCount,
    settings.chain.min,
    settings.chain.max,
    settings.chain.parentheses ? 1 : 0,
    operators,
  ].join(',');
  return `${standard}|${chain}`;
}

export function sameSettings(a: Settings, b: Settings): boolean {
  return (
    a.mode === b.mode &&
    a.durationSec === b.durationSec &&
    settingsBody(a) === settingsBody(b)
  );
}

export function matchingPreset(settings: Settings): Preset | null {
  return PRESETS.find((preset) => sameSettings(preset.settings, settings)) ?? null;
}

export function settingsError(settings: Settings): string | null {
  if (settings.durationSec !== null && !isAllowedDuration(settings.durationSec)) {
    return 'Choose a duration.';
  }
  for (const operation of OPERATIONS) {
    const message = rangeError(operationLabel(operation), settings.standard.ranges[operation]);
    if (message) return message;
  }
  if (settings.mode === 'standard') {
    if (!OPERATIONS.some((operation) => settings.standard.enabled[operation])) {
      return 'Choose at least one operation.';
    }
    if (settings.standard.enabled.div && settings.standard.ranges.div.leftMax === 0) {
      return 'Division needs a non-zero divisor.';
    }
  }
  const chain = settings.chain;
  if (!Number.isInteger(chain.opCount) || chain.opCount < 2 || chain.opCount > 4) {
    return 'Chains need 2 to 4 operations.';
  }
  if (
    !Number.isInteger(chain.min) ||
    !Number.isInteger(chain.max) ||
    chain.min < 0 ||
    chain.max > 99999 ||
    chain.min > chain.max
  ) {
    return 'Operand range must be whole numbers from 0 to 99999.';
  }
  if (chain.max < 1) {
    return 'Operand range needs a positive number.';
  }
  const enabled = OPERATORS.filter((op) => chain.operators[op]);
  if (settings.mode === 'chain' && enabled.length === 0) {
    return 'Choose at least one operator.';
  }
  if (
    settings.mode === 'chain' &&
    enabled.length === 1 &&
    enabled[0] === '-' &&
    chain.min * chain.opCount > chain.max
  ) {
    return 'Widen the range so subtraction stays non-negative.';
  }
  return null;
}

function rangeError(label: string, range: RangePair): string | null {
  const values = [range.leftMin, range.leftMax, range.rightMin, range.rightMax];
  if (values.some((value) => !Number.isInteger(value) || value < 0 || value > 99999)) {
    return `${label} ranges must be whole numbers from 0 to 99999.`;
  }
  if (range.leftMin > range.leftMax || range.rightMin > range.rightMax) {
    return `${label}: minimum cannot be above maximum.`;
  }
  return null;
}

function operationLabel(operation: Operation): string {
  if (operation === 'add') return 'Addition';
  if (operation === 'sub') return 'Subtraction';
  if (operation === 'mul') return 'Multiplication';
  return 'Division';
}

export function loadSettings(storage: Pick<Storage, 'getItem'>): Settings {
  const raw = storage.getItem(SETTINGS_KEY);
  if (!raw) return defaultSettings();
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isSettings(parsed)) return defaultSettings();
    const normalized = normalizeSettings(parsed);
    if (settingsError(normalized)) return defaultSettings();
    return normalized;
  } catch {
    return defaultSettings();
  }
}

export function saveSettings(storage: Pick<Storage, 'setItem'>, settings: Settings): void {
  storage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export function isSettings(value: unknown): value is Settings {
  if (!isRecord(value)) return false;
  if (value.mode !== 'standard' && value.mode !== 'chain') return false;
  if (!isStoredDuration(value.durationSec)) return false;
  if (value.adaptive !== undefined && typeof value.adaptive !== 'boolean') return false;
  if (value.countInHistory !== undefined && typeof value.countInHistory !== 'boolean') return false;
  if (!isStandardConfig(value.standard) || !isChainConfig(value.chain)) return false;
  return true;
}

function isStandardConfig(value: unknown): value is StandardConfig {
  if (!isRecord(value)) return false;
  const enabled = value.enabled;
  const ranges = value.ranges;
  if (!isRecord(enabled) || !isRecord(ranges)) return false;
  return OPERATIONS.every((operation) => {
    return typeof enabled[operation] === 'boolean' && isRangePair(ranges[operation]);
  });
}

function isChainConfig(value: unknown): value is ChainConfig {
  if (!isRecord(value)) return false;
  const operators = value.operators;
  if (!isRecord(operators)) return false;
  if (typeof value.opCount !== 'number' || typeof value.min !== 'number' || typeof value.max !== 'number') {
    return false;
  }
  if (typeof value.parentheses !== 'boolean') return false;
  return OPERATORS.every((op) => typeof operators[op] === 'boolean');
}

function isRangePair(value: unknown): value is RangePair {
  if (!isRecord(value)) return false;
  return ['leftMin', 'leftMax', 'rightMin', 'rightMax'].every((key) => typeof value[key] === 'number');
}

function isStoredDuration(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isInteger(value) && value > 0);
}

function isAllowedDuration(value: number): boolean {
  return durationChoice(value) === value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function combinationLabel(settings: Settings, includeDuration = true): string {
  const preset = matchingDrillPreset(settings);
  const adaptive = adaptiveEnabled(settings) ? ' · adaptive' : '';
  if (preset) {
    if (!includeDuration || settings.durationSec === preset.settings.durationSec) return `${preset.name}${adaptive}`;
    return `${preset.name} · ${durationText(settings.durationSec)}${adaptive}`;
  }
  const duration = includeDuration ? ` ${durationText(settings.durationSec)}` : '';
  if (settings.mode === 'chain') {
    const symbols = operatorGlyphs(settings.chain);
    const parens = settings.chain.parentheses ? 'parens' : 'no parens';
    return `Chains${duration} · ${settings.chain.opCount} ops · ${settings.chain.min}–${settings.chain.max} · ${parens} · ${symbols}${adaptive}`;
  }
  const parts = OPERATIONS.filter((operation) => settings.standard.enabled[operation]).map((operation) => {
    const range = settings.standard.ranges[operation];
    const symbol = operation === 'add' ? '+' : operation === 'sub' ? '−' : operation === 'mul' ? '×' : '÷';
    return `${symbol} ${range.leftMin}–${range.leftMax},${range.rightMin}–${range.rightMax}`;
  });
  return `Standard${duration} · ${parts.join(' · ')}${adaptive}`;
}

function matchingDrillPreset(settings: Settings): Preset | null {
  return PRESETS.find((preset) => drillBody(preset.settings) === drillBody(settings)) ?? null;
}

function drillBody(settings: Settings): string {
  return `${settings.mode}|${settingsBody(settings)}`;
}

function durationText(seconds: number | null): string {
  return seconds === null ? '∞' : `${seconds}s`;
}

function operatorGlyphs(chain: ChainConfig): string {
  const glyphs: Partial<Record<Operator, string>> = { '+': '+', '-': '−', '*': '×', '/': '÷' };
  return OPERATORS.filter((op) => chain.operators[op])
    .map((op) => glyphs[op])
    .join('');
}
