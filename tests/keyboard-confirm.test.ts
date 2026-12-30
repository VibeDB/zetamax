import { describe, expect, it } from 'vitest';
import {
  confirmKeyboardAnswer,
  editRejectedAnswer,
  editRejectedValue,
  isConfirmKey,
  isKeyboardConfirmKey,
} from '../src/keyboard-confirm';
import type { KeyboardAnswer } from '../src/keyboard-confirm';

function typed(value: string, rejected = false): KeyboardAnswer {
  return { value, rejected };
}

describe('numpad confirm keys', () => {
  it('treats only numpad Enter and numpad = as confirm', () => {
    expect(isKeyboardConfirmKey('NumpadEnter')).toBe(true);
    expect(isKeyboardConfirmKey('NumpadEqual')).toBe(true);
    expect(isKeyboardConfirmKey('Enter')).toBe(false);
    expect(isKeyboardConfirmKey('Equal')).toBe(false);
    expect(isKeyboardConfirmKey('NumpadAdd')).toBe(false);
  });

  it('maps keypad Enter to confirm only on a coarse pointer', () => {
    expect(isConfirmKey('Enter', 'Enter', true)).toBe(true);
    expect(isConfirmKey('NumpadEnter', 'Enter', true)).toBe(true);
    expect(isConfirmKey('Enter', 'Enter', false)).toBe(false);
    expect(isConfirmKey('NumpadEnter', 'Enter', false)).toBe(true);
    expect(isConfirmKey('NumpadEqual', '=', false)).toBe(true);
    expect(isConfirmKey('Equal', '=', true)).toBe(false);
  });
});

describe('confirming a typed answer', () => {
  it('marks a non-empty field rejected and keeps the typed number', () => {
    expect(confirmKeyboardAnswer(typed('12'))).toEqual(typed('12', true));
    expect(confirmKeyboardAnswer(typed('-'))).toEqual(typed('-', true));
    expect(confirmKeyboardAnswer(typed('-8'))).toEqual(typed('-8', true));
  });

  it('does nothing when the field is empty', () => {
    expect(confirmKeyboardAnswer(typed(''))).toEqual(typed(''));
    expect(confirmKeyboardAnswer(typed('', true))).toEqual(typed('', true));
  });

  it('stays rejected when confirmed again', () => {
    const once = confirmKeyboardAnswer(typed('15'));
    expect(confirmKeyboardAnswer(once)).toEqual(typed('15', true));
  });
});

describe('editing a rejected answer', () => {
  it('replaces the rejected number with the next digit', () => {
    const rejected = confirmKeyboardAnswer(typed('12'));
    expect(editRejectedAnswer(rejected, '4')).toEqual(typed('4'));
    expect(editRejectedAnswer(rejected, '0')).toEqual(typed('0'));
  });

  it('treats a minus sign as the start of the next number', () => {
    const rejected = confirmKeyboardAnswer(typed('9'));
    expect(editRejectedAnswer(rejected, '-')).toEqual(typed('-'));
  });

  it('clears a rejected answer on Backspace or Delete', () => {
    const rejected = confirmKeyboardAnswer(typed('27'));
    expect(editRejectedAnswer(rejected, 'Backspace')).toEqual(typed(''));
    expect(editRejectedAnswer(rejected, 'Delete')).toEqual(typed(''));
  });

  it('leaves a rejected answer alone for other keys', () => {
    const rejected = confirmKeyboardAnswer(typed('27'));
    expect(editRejectedAnswer(rejected, 'ArrowLeft')).toEqual(rejected);
    expect(editRejectedAnswer(rejected, 'Enter')).toEqual(rejected);
    expect(editRejectedAnswer(rejected, '=')).toEqual(rejected);
  });

  it('does not rewrite a field that was never confirmed', () => {
    expect(editRejectedAnswer(typed('12'), '3')).toEqual(typed('12'));
    expect(editRejectedAnswer(typed('12'), 'Backspace')).toEqual(typed('12'));
  });

  it('lets a replacement digit stand so a correct answer can still advance', () => {
    const rejected = confirmKeyboardAnswer(typed('11'));
    const next = editRejectedAnswer(rejected, '4');
    expect(next).toEqual(typed('4'));
    expect(next.rejected).toBe(false);
    expect(Number(next.value)).toBe(4);
  });
});

describe('editing a rejected answer from a virtual keyboard', () => {
  it('replaces the rejected number when the next digit is appended or typed over', () => {
    const rejected = confirmKeyboardAnswer(typed('12'));
    expect(editRejectedValue(rejected, '124')).toEqual(typed('4'));
    expect(editRejectedValue(rejected, '4')).toEqual(typed('4'));
  });

  it('clears when the keypad deletes from the rejected number', () => {
    const rejected = confirmKeyboardAnswer(typed('27'));
    expect(editRejectedValue(rejected, '2')).toEqual(typed(''));
    expect(editRejectedValue(rejected, '')).toEqual(typed(''));
  });

  it('keeps the rejection when the value did not change', () => {
    const rejected = confirmKeyboardAnswer(typed('15'));
    expect(editRejectedValue(rejected, '15')).toEqual(typed('15', true));
  });

  it('does not rewrite a field that was never confirmed', () => {
    expect(editRejectedValue(typed('12'), '123')).toEqual(typed('12'));
  });
});
