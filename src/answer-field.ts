import {
  confirmKeyboardAnswer,
  editRejectedAnswer,
  editRejectedValue,
  startsNextAnswer,
} from './keyboard-confirm';
import type { KeyboardAnswer } from './keyboard-confirm';
import type { AnswerTone } from './voice-type';

export interface AnswerFieldElements {
  input: HTMLInputElement;
  caret: HTMLElement;
  slot: HTMLElement;
  playBand: HTMLElement;
  equation: HTMLElement;
}

export interface AnswerField {
  readonly input: HTMLInputElement;
  rejected(): boolean;
  voicing(): boolean;
  setTone(tone: AnswerTone): void;
  placeCaret(): void;
  fitEquation(): void;
  clear(): void;
  sanitizeValue(): string;
  readKeyboard(): KeyboardAnswer;
  writeKeyboard(answer: KeyboardAnswer): void;
  confirmTyped(): void;
  applyRejectedKey(event: KeyboardEvent, onNextAnswer: () => void): boolean;
  applyRejectedInput(onNextAnswer: () => void): void;
  paintSpoken(text: string): void;
}

const INTERACTIVE_FOCUS =
  'button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])';

/** Refocus the answer field only when play lost focus without moving to another control. */
export function shouldRefocusAnswer(relatedTarget: EventTarget | null): boolean {
  if (!(relatedTarget instanceof Element)) return true;
  if (relatedTarget.closest('[data-keep-answer-focus]')) return true;
  return relatedTarget.closest(INTERACTIVE_FOCUS) === null;
}

/** Keep a leading minus and digits, drop other characters, and strip extra leading zeros. */
export function sanitize(raw: string): string {
  const negative = raw.startsWith('-');
  const digits = raw.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  if (!digits) return negative ? '-' : '';
  return `${negative ? '-' : ''}${digits}`;
}

export function readTyped(clean: string): number | null {
  if (!/^-?\d+$/.test(clean)) return null;
  const value = Number(clean);
  if (!Number.isSafeInteger(value) || Object.is(value, -0)) return null;
  return value;
}

export function editsAnswer(key: string): boolean {
  if (key === 'Backspace' || key === 'Delete' || key === '-' || key === 'ArrowLeft' || key === 'ArrowRight') {
    return true;
  }
  return key === 'Home' || key === 'End' || (key.length === 1 && key >= '0' && key <= '9');
}

/** Width in `ch` units. A minus is narrower or wider than a digit depending on the font. */
export function answerWidthCh(text: string, minusCh: number): number {
  if (!text.includes('-')) return text.length;
  let width = 0;
  for (const char of text) width += char === '-' ? minusCh : 1;
  return width;
}

export function createAnswerField(elements: AnswerFieldElements): AnswerField {
  const { input, caret, slot, playBand, equation } = elements;
  let rejected = false;
  let rejectedValue = '';
  let voicing = false;
  let minusWidth: { font: string; ch: number } | null = null;

  function setTone(tone: AnswerTone): void {
    slot.classList.toggle('answer-correct', tone === 'correct');
    slot.classList.toggle('answer-wrong', tone === 'wrong');
  }

  function minusCh(): number {
    const computed = getComputedStyle(input);
    const font = `${computed.font}|${computed.fontVariantNumeric}`;
    if (minusWidth?.font === font) return minusWidth.ch;
    const probe = document.createElement('span');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.position = 'absolute';
    probe.style.visibility = 'hidden';
    probe.style.whiteSpace = 'pre';
    probe.style.font = computed.font;
    probe.style.fontVariantNumeric = computed.fontVariantNumeric;
    probe.textContent = '0';
    document.body.append(probe);
    const digit = probe.getBoundingClientRect().width;
    probe.textContent = '-';
    const minus = probe.getBoundingClientRect().width;
    probe.remove();
    const ch = digit > 0 ? minus / digit : 1;
    minusWidth = { font, ch };
    return ch;
  }

  function textCh(text: string): number {
    return answerWidthCh(text, text.includes('-') ? minusCh() : 1);
  }

  function placeCaret(): void {
    const value = input.value;
    const length = value.length;
    const index =
      input.selectionDirection === 'backward' ? (input.selectionStart ?? 0) : (input.selectionEnd ?? length);
    input.style.width = `calc(${Math.max(textCh(value), 7)}ch + 2px)`;
    caret.style.transform = `translateX(${textCh(value.slice(0, index))}ch)`;
  }

  function fitEquation(): void {
    const style = getComputedStyle(playBand);
    const available = playBand.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    if (available <= 0) return;
    equation.style.fontSize = '';
    let px = parseFloat(getComputedStyle(equation).fontSize);
    while (px > 10 && equation.scrollWidth > available) {
      px -= 2;
      equation.style.fontSize = `${px}px`;
    }
  }

  function paintKeyboardAnswer(): void {
    setTone(rejected ? 'wrong' : 'none');
    placeCaret();
    fitEquation();
  }

  function readKeyboard(): KeyboardAnswer {
    return { value: sanitize(input.value), rejected };
  }

  function writeKeyboard(answer: KeyboardAnswer): void {
    rejected = answer.rejected;
    rejectedValue = answer.rejected ? answer.value : '';
    input.value = answer.value;
    input.setSelectionRange(answer.value.length, answer.value.length);
    paintKeyboardAnswer();
  }

  return {
    input,
    rejected: () => rejected,
    voicing: () => voicing,
    setTone,
    placeCaret,
    fitEquation,
    clear(): void {
      rejected = false;
      rejectedValue = '';
      input.value = '';
      setTone('none');
      placeCaret();
    },
    sanitizeValue(): string {
      const clean = sanitize(input.value);
      if (clean !== input.value) {
        input.value = clean;
        input.setSelectionRange(clean.length, clean.length);
      }
      return clean;
    },
    readKeyboard,
    writeKeyboard,
    confirmTyped(): void {
      const next = confirmKeyboardAnswer(readKeyboard());
      if (!next.rejected) return;
      writeKeyboard(next);
    },
    applyRejectedKey(event: KeyboardEvent, onNextAnswer: () => void): boolean {
      if (event.key !== 'Backspace' && event.key !== 'Delete' && !startsNextAnswer(event.key)) return false;
      event.preventDefault();
      writeKeyboard(editRejectedAnswer(readKeyboard(), event.key));
      if (startsNextAnswer(event.key)) onNextAnswer();
      return true;
    },
    applyRejectedInput(onNextAnswer: () => void): void {
      if (!rejected) return;
      const next = editRejectedValue({ value: rejectedValue, rejected: true }, sanitize(input.value));
      writeKeyboard(next);
      if (!next.rejected && next.value !== '' && next.value !== '-') onNextAnswer();
    },
    paintSpoken(text: string): void {
      rejected = false;
      rejectedValue = '';
      voicing = true;
      input.value = text;
      input.setSelectionRange(text.length, text.length);
      placeCaret();
      fitEquation();
      voicing = false;
    },
  };
}
