import { DURATION_OPTIONS, durationChoice } from './duration';
import {
  cloneSettings,
  countInHistoryEnabled,
  matchingPreset,
  PRESETS,
  saveSettings,
  settingsError,
} from './settings';
import type { Settings } from './types';
import { OPERATIONS, OPERATORS } from './types';
import type { Operation, Operator } from './types';

export interface SettingsFormElements {
  presetSelect: HTMLSelectElement;
  durationInput: HTMLSelectElement;
  adaptiveInput: HTMLInputElement;
  countInHistoryInput: HTMLInputElement;
  opCountInput: HTMLInputElement;
  operandMinInput: HTMLInputElement;
  operandMaxInput: HTMLInputElement;
  standardFields: HTMLElement;
  chainFields: HTMLElement;
  formError: HTMLElement;
  voiceInput: HTMLInputElement;
  voiceEngine: HTMLSelectElement;
  voiceKey: HTMLInputElement;
}

export interface SettingsForm {
  settings(): Settings;
  setSettings(value: Settings): void;
  buildPresetOptions(): void;
  fillForm(value: Settings): void;
  readForm(): Settings;
  onFormEdit(event: Event): void;
  setError(message: string): void;
}

export function readDuration(value: string): number | null {
  if (value === 'inf') return null;
  const parsed = Number(value);
  return durationChoice(Number.isFinite(parsed) ? parsed : 120);
}

export function readNum(input: HTMLInputElement): number {
  if (input.value.trim() === '') return Number.NaN;
  return Math.round(Number(input.value));
}

export function createSettingsForm(
  elements: SettingsFormElements,
  storage: Pick<Storage, 'setItem'>,
  initial: Settings,
): SettingsForm {
  const {
    presetSelect,
    durationInput,
    adaptiveInput,
    countInHistoryInput,
    opCountInput,
    operandMinInput,
    operandMaxInput,
    standardFields,
    chainFields,
    formError,
    voiceInput,
    voiceEngine,
    voiceKey,
  } = elements;

  let settings = initial;
  let filling = false;

  function setError(message: string): void {
    formError.textContent = message;
  }

  function updateModeVisibility(): void {
    const chain = document.querySelector<HTMLInputElement>('input[name="mode"]:checked')?.value === 'chain';
    standardFields.hidden = chain;
    chainFields.hidden = !chain;
  }

  function fillForm(value: Settings): void {
    filling = true;
    durationInput.value = value.durationSec === null ? 'inf' : String(durationChoice(value.durationSec));
    adaptiveInput.checked = value.adaptive === true;
    countInHistoryInput.checked = countInHistoryEnabled(value);
    for (const operation of OPERATIONS) {
      const row = opRow(operation);
      field(row, 'enabled').checked = value.standard.enabled[operation];
      const range = value.standard.ranges[operation];
      field(row, 'leftMin').value = String(range.leftMin);
      field(row, 'leftMax').value = String(range.leftMax);
      field(row, 'rightMin').value = String(range.rightMin);
      field(row, 'rightMax').value = String(range.rightMax);
    }
    opCountInput.value = String(value.chain.opCount);
    operandMinInput.value = String(value.chain.min);
    operandMaxInput.value = String(value.chain.max);
    for (const operator of OPERATORS) {
      operatorBox(operator).checked = value.chain.operators[operator];
    }
    radio('mode', value.mode);
    radio('parentheses', value.chain.parentheses ? 'on' : 'off');
    presetSelect.value = matchingPreset(value)?.id ?? 'custom';
    updateModeVisibility();
    filling = false;
  }

  function readForm(): Settings {
    const enabled = recordFrom(OPERATIONS, (operation) => field(opRow(operation), 'enabled').checked);
    const ranges = recordFrom(OPERATIONS, (operation) => {
      const row = opRow(operation);
      return {
        leftMin: readNum(field(row, 'leftMin')),
        leftMax: readNum(field(row, 'leftMax')),
        rightMin: readNum(field(row, 'rightMin')),
        rightMax: readNum(field(row, 'rightMax')),
      };
    });
    const operators = recordFrom(OPERATORS, (operator) => operatorBox(operator).checked);
    const modeInput = document.querySelector<HTMLInputElement>('input[name="mode"]:checked');
    const parenInput = document.querySelector<HTMLInputElement>('input[name="parentheses"]:checked');
    const mode = modeInput?.value === 'chain' ? 'chain' : 'standard';
    return {
      mode,
      durationSec: readDuration(durationInput.value),
      adaptive: adaptiveInput.checked,
      countInHistory: countInHistoryInput.checked,
      standard: { enabled, ranges },
      chain: {
        opCount: readNum(opCountInput),
        min: readNum(operandMinInput),
        max: readNum(operandMaxInput),
        parentheses: parenInput?.value === 'on',
        operators,
      },
    };
  }

  function onFormEdit(event: Event): void {
    if (filling) return;
    const target = event.target;
    if (target === voiceInput || target === voiceEngine || target === voiceKey) return;
    if (target === presetSelect) {
      if (presetSelect.value === 'custom') return;
      const preset = PRESETS.find((item) => item.id === presetSelect.value);
      if (!preset) return;
      const adaptive = settings.adaptive;
      const countInHistory = countInHistoryEnabled(settings);
      settings = cloneSettings(preset.settings);
      settings.adaptive = adaptive;
      settings.countInHistory = countInHistory;
      fillForm(settings);
      saveSettings(storage, settings);
      formError.textContent = '';
      return;
    }
    settings = readForm();
    presetSelect.value = matchingPreset(settings)?.id ?? 'custom';
    updateModeVisibility();
    formError.textContent = '';
    if (!settingsError(settings)) saveSettings(storage, settings);
  }

  return {
    settings: () => settings,
    setSettings(value: Settings): void {
      settings = value;
    },
    buildPresetOptions(): void {
      const custom = document.createElement('option');
      custom.value = 'custom';
      custom.textContent = 'Custom';
      presetSelect.append(custom);
      for (const preset of PRESETS) {
        const option = document.createElement('option');
        option.value = preset.id;
        option.textContent = preset.name;
        presetSelect.append(option);
      }
      durationInput.replaceChildren();
      for (const seconds of DURATION_OPTIONS) {
        const option = document.createElement('option');
        option.value = String(seconds);
        option.textContent = `${seconds} s`;
        durationInput.append(option);
      }
      const unlimited = document.createElement('option');
      unlimited.value = 'inf';
      unlimited.textContent = '∞';
      durationInput.append(unlimited);
    },
    fillForm,
    readForm,
    onFormEdit,
    setError,
  };
}

function recordFrom<K extends string, V>(keys: readonly K[], valueOf: (key: K) => V): Record<K, V> {
  return Object.fromEntries(keys.map((key) => [key, valueOf(key)])) as Record<K, V>;
}

function opRow(operation: Operation): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-op="${operation}"]`);
  if (!row) throw new Error(`Missing operation row ${operation}`);
  return row;
}

function field(row: ParentNode, name: string): HTMLInputElement {
  const input = row.querySelector<HTMLInputElement>(`[data-field="${name}"]`);
  if (!input) throw new Error(`Missing field ${name}`);
  return input;
}

function operatorBox(operator: Operator): HTMLInputElement {
  for (const input of document.querySelectorAll<HTMLInputElement>('[data-operator]')) {
    if (input.dataset.operator === operator) return input;
  }
  throw new Error(`Missing operator ${operator}`);
}

function radio(name: string, value: string): void {
  const input = document.querySelector<HTMLInputElement>(`input[name="${name}"][value="${value}"]`);
  if (input) input.checked = true;
}
