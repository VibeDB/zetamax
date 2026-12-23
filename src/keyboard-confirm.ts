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
