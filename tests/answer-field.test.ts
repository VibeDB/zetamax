/** @vitest-environment jsdom */

import { describe, expect, it } from 'vitest';
import { answerWidthCh, editsAnswer, readTyped, sanitize, shouldRefocusAnswer } from '../src/answer-field';

describe('sanitize', () => {
  it('keeps a leading minus and digits', () => {
    expect(sanitize('-12')).toBe('-12');
    expect(sanitize('7')).toBe('7');
  });

  it('drops other characters and extra leading zeros', () => {
    expect(sanitize('0a12')).toBe('12');
    expect(sanitize('0012')).toBe('12');
    expect(sanitize('-00')).toBe('-0');
    expect(sanitize('00')).toBe('0');
    expect(sanitize('abc')).toBe('');
    expect(sanitize('-')).toBe('-');
  });
});

describe('readTyped', () => {
  it('parses a complete integer, including a negative', () => {
    expect(readTyped('12')).toBe(12);
    expect(readTyped('-8')).toBe(-8);
    expect(readTyped('0')).toBe(0);
  });

  it('rejects incomplete, unsafe, or negative-zero text', () => {
    expect(readTyped('')).toBeNull();
    expect(readTyped('-')).toBeNull();
    expect(readTyped('1.5')).toBeNull();
    expect(readTyped('-0')).toBeNull();
    expect(readTyped(String(Number.MAX_SAFE_INTEGER + 1))).toBeNull();
  });
});

describe('editsAnswer', () => {
  it('treats digits, minus, and caret keys as answer edits', () => {
    expect(editsAnswer('4')).toBe(true);
    expect(editsAnswer('-')).toBe(true);
    expect(editsAnswer('Backspace')).toBe(true);
    expect(editsAnswer('ArrowLeft')).toBe(true);
    expect(editsAnswer('Home')).toBe(true);
  });

  it('ignores keys that do not change the answer field', () => {
    expect(editsAnswer('Enter')).toBe(false);
    expect(editsAnswer('Escape')).toBe(false);
    expect(editsAnswer('r')).toBe(false);
  });
});

describe('shouldRefocusAnswer', () => {
  it('refocuses when play lost focus without moving to another control', () => {
    expect(shouldRefocusAnswer(null)).toBe(true);
    const label = document.createElement('div');
    expect(shouldRefocusAnswer(label)).toBe(true);
  });

  it('leaves focus on buttons, inputs, and selects', () => {
    const button = document.createElement('button');
    const input = document.createElement('input');
    const select = document.createElement('select');
    expect(shouldRefocusAnswer(button)).toBe(false);
    expect(shouldRefocusAnswer(input)).toBe(false);
    expect(shouldRefocusAnswer(select)).toBe(false);
  });

  it('refocuses after a play control that must keep the answer field focused', () => {
    const button = document.createElement('button');
    button.setAttribute('data-keep-answer-focus', '');
    expect(shouldRefocusAnswer(button)).toBe(true);
  });
});

describe('answerWidthCh', () => {
  it('counts ordinary characters as one ch each', () => {
    expect(answerWidthCh('12', 0.6)).toBe(2);
  });

  it('uses the measured minus width when the text contains a minus', () => {
    expect(answerWidthCh('-8', 0.6)).toBe(1.6);
  });
});
