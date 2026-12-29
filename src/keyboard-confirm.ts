/** A typed answer sitting in the drill field. */
export interface KeyboardAnswer {
  value: string;
  rejected: boolean;
}

/** Numpad Enter and numpad = confirm a typed answer. Main Enter and = do not. */
export function isKeyboardConfirmKey(code: string): boolean {
  return code === 'NumpadEnter' || code === 'NumpadEqual';
}

/**
 * Desktop confirm stays on the numpad. A coarse-pointer keypad Enter or Go
 * also confirms, because that keyboard has no numpad Enter.
 */
export function isConfirmKey(code: string, key: string, coarsePointer: boolean): boolean {
  if (isKeyboardConfirmKey(code)) return true;
  return coarsePointer && (key === 'Enter' || code === 'Enter');
}

/**
 * Confirming marks a non-empty field wrong and leaves the same question up.
 * An empty field is ignored. Confirming again keeps the rejection.
 */
export function confirmKeyboardAnswer(answer: KeyboardAnswer): KeyboardAnswer {
  if (answer.value === '') return answer;
  return { value: answer.value, rejected: true };
}

/**
 * After a rejection, a digit or minus starts the next number and replaces
 * the field. Backspace or Delete clears it. Other keys leave the rejection.
 */
export function editRejectedAnswer(answer: KeyboardAnswer, key: string): KeyboardAnswer {
  if (!answer.rejected) return answer;
  if (key === 'Backspace' || key === 'Delete') return { value: '', rejected: false };
  if (startsNextAnswer(key)) return { value: key, rejected: false };
  return answer;
}

export function startsNextAnswer(key: string): boolean {
  return key === '-' || (key.length === 1 && key >= '0' && key <= '9');
}

/**
 * Virtual keyboards often skip keydown and only change the field value.
 * After a rejection, a shorter value clears, extra digits start the next
 * answer, and an unchanged value stays rejected.
 */
export function editRejectedValue(answer: KeyboardAnswer, nextValue: string): KeyboardAnswer {
  if (!answer.rejected) return answer;
  if (nextValue === answer.value) return answer;
  if (nextValue === '' || (answer.value.startsWith(nextValue) && nextValue.length < answer.value.length)) {
    return { value: '', rejected: false };
  }
  const added = nextValue.startsWith(answer.value) ? nextValue.slice(answer.value.length) : nextValue;
  const negative = added.startsWith('-');
  const digits = added.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  if (!digits && !negative) return { value: '', rejected: false };
  if (!digits) return { value: '-', rejected: false };
  return { value: `${negative ? '-' : ''}${digits}`, rejected: false };
}
