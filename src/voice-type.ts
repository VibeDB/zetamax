import { emptySpeechCursor, frenchNumberCanGrow, sealSpeech, stepSpeech } from './french';
import type { SpeechCursor, SpeechStep } from './french';

/** Gap between digits as a spoken number lands in the answer field. */
export const VOICE_DIGIT_MS = 70;

/** Stillness after a wrong spoken number, before it is checked. */
export const VOICE_SETTLE_MS = 150;

/** Green stays this long after a correct spoken number is fully typed, then the drill advances. */
export const VOICE_CORRECT_MS = 1000;

/**
 * A partial that can still grow must sit still this long before it is typed.
 * Compound hundreds can linger around half a second before the rest arrives.
 */
export const VOICE_PARTIAL_MS = 600;

/** Background on the answer field. Keyboard answers stay plain. */
export type AnswerTone = 'none' | 'correct' | 'wrong';

/**
 * Green or red only once a spoken number is fully typed.
 * A prefix still arriving, and anything from the keyboard, stay plain.
 */
export function answerTone(
  source: 'keyboard' | 'voice',
  phase: 'typing' | 'ready',
  value: number,
  answer: number,
): AnswerTone {
  if (source !== 'voice' || phase !== 'ready') return 'none';
  return value === answer ? 'correct' : 'wrong';
}

/**
 * Types a spoken number one character at a time, then commits it.
 * A newer number replaces an in-flight one. `stop` drops every timer.
 * The field is tinted only after the full number is on screen.
 * A correct number then waits a second, still green, before it is checked.
 */
export class SpokenDigits {
  private timer: number | null = null;
  private generation = 0;
  /** Digits still being typed or waiting out the settle pause. */
  private pending = '';
  /** Characters already painted for `pending`. */
  private written = '';
  /** Number left on screen after it settled, so a repeat does not retype it. */
  private shown = '';
  private tone: AnswerTone = 'none';

  constructor(
    private readonly paint: (text: string) => void,
    private readonly commit: (value: number) => void,
    private readonly schedule: (fn: () => void, ms: number) => number,
    private readonly cancelTimer: (id: number) => void,
    private readonly onTone: (tone: AnswerTone) => void = () => undefined,
    private readonly expectedAnswer: () => number | null = () => null,
  ) {}

  offer(value: number): void {
    if (!Number.isSafeInteger(value)) return;
    const text = String(value);
    if (text === this.pending || (text === this.shown && this.pending === '')) return;
    this.clearTimer();
    this.shown = '';
    this.emit('none');
    if (this.written && text.startsWith(this.written)) {
      this.pending = text;
      if (this.written.length === text.length) {
        this.reveal('ready');
        this.arm(this.holdReady());
      } else {
        this.arm(VOICE_DIGIT_MS);
      }
      return;
    }
    this.pending = text;
    this.written = '';
    this.paint('');
    this.arm(VOICE_DIGIT_MS);
  }

  /**
   * Keyboard input, a new question, or the end of the drill.
   * Leaves the field as it is.
   */
  stop(): void {
    this.generation += 1;
    this.clearTimer();
    this.pending = '';
    this.written = '';
    this.shown = '';
    this.emit('none');
  }

  /** A newer partial replaced this number. Clears it so it cannot be checked. */
  abandon(): void {
    const busy = this.pending !== '' || this.written !== '' || this.shown !== '';
    this.stop();
    if (busy) this.paint('');
  }

  private arm(ms: number): void {
    const generation = this.generation;
    this.timer = this.schedule(() => {
      if (generation !== this.generation) return;
      this.timer = null;
      this.tick(generation);
    }, ms);
  }

  private tick(generation: number): void {
    if (!this.pending || generation !== this.generation) return;
    if (this.written.length < this.pending.length) {
      this.written = this.pending.slice(0, this.written.length + 1);
      this.paint(this.written);
      if (generation !== this.generation || !this.pending) return;
      const last = this.written.length === this.pending.length;
      this.reveal(last ? 'ready' : 'typing');
      if (generation !== this.generation || !this.pending) return;
      this.arm(last ? this.holdReady() : VOICE_DIGIT_MS);
      return;
    }
    const value = Number(this.pending);
    this.shown = this.pending;
    this.pending = '';
    this.written = '';
    this.commit(value);
  }

  private holdReady(): number {
    const answer = this.expectedAnswer();
    if (answer !== null && this.pending !== '' && Number(this.pending) === answer) return VOICE_CORRECT_MS;
    return VOICE_SETTLE_MS;
  }

  private reveal(phase: 'typing' | 'ready'): void {
    const answer = this.expectedAnswer();
    if (answer === null || !this.pending) {
      this.emit('none');
      return;
    }
    const value = Number(phase === 'ready' ? this.pending : this.written);
    this.emit(answerTone('voice', phase, value, answer));
  }

  private emit(tone: AnswerTone): void {
    if (this.tone === tone) return;
    this.tone = tone;
    this.onTone(tone);
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    this.cancelTimer(this.timer);
    this.timer = null;
  }
}

/**
 * Keeps a partial that can still grow off the answer field until it settles,
 * a final result arrives, or the phrase becomes a finished number.
 * Repeated copies of the same partial do not restart the wait. An empty
 * partial pauses the wait: Vosk often clears "quatre" before "quatre-vingts".
 */
export class PartialSpeech {
  private timer: number | null = null;
  private generation = 0;
  private heldText = '';
  private heldValue = 0;
  private released = '';

  constructor(
    private readonly offer: (value: number) => void,
    private readonly schedule: (fn: () => void, ms: number) => number,
    private readonly cancelTimer: (id: number) => void,
    private readonly onDefer: () => void = () => undefined,
  ) {}

  submit(value: number, text: string, phase: 'partial' | 'final'): void {
    if (phase === 'final' || !frenchNumberCanGrow(text)) {
      this.clearTimer();
      this.heldText = '';
      this.released = text;
      this.offer(value);
      return;
    }
    if (text === this.released || (text === this.heldText && this.timer !== null)) return;
    this.clearTimer();
    this.heldText = text;
    this.heldValue = value;
    this.released = '';
    this.onDefer();
    this.arm();
  }

  /** Vosk dropped the live hypothesis. Keep the hold, but do not type it yet. */
  pause(): void {
    this.clearTimer();
  }

  cancel(): void {
    this.generation += 1;
    this.clearTimer();
    this.heldText = '';
    this.released = '';
  }

  private arm(): void {
    const generation = this.generation;
    const text = this.heldText;
    const value = this.heldValue;
    this.timer = this.schedule(() => {
      if (generation !== this.generation) return;
      this.timer = null;
      if (this.heldText !== text) return;
      this.heldText = '';
      this.released = text;
      this.offer(value);
    }, VOICE_PARTIAL_MS);
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    this.cancelTimer(this.timer);
    this.timer = null;
  }
}

export interface SpeechFollow {
  cursor: SpeechCursor;
  /** Canonical transcript of the number currently being typed. */
  anchor: string;
}

export function emptyFollow(): SpeechFollow {
  return { cursor: emptySpeechCursor(), anchor: '' };
}

export interface SpeechFollowStep {
  follow: SpeechFollow;
  value: number | null;
  /** The live phrase no longer supports the number being typed. */
  disarm: boolean;
}

/**
 * A partial match is not consumed yet, so "quarante" can still become
 * "quarante deux" before the typed prefix is checked.
 */
export function followSpeech(
  follow: SpeechFollow,
  raw: string,
  target: number,
  phase: 'partial' | 'final',
  now: number,
): SpeechFollowStep {
  const step = stepSpeech(follow.cursor, raw, target, phase, now);
  const defer = phase === 'partial' && step.matched && step.value !== null;
  let anchor = follow.anchor;
  let disarm = false;
  if (step.value !== null) anchor = step.heard;
  else if (shouldDisarm(anchor, follow.cursor, step)) {
    disarm = true;
    anchor = '';
  }
  return { follow: { cursor: defer ? follow.cursor : step.cursor, anchor }, value: step.value, disarm };
}

/** Mark the typed answer as used so it cannot solve the next question. */
export function commitFollow(follow: SpeechFollow, target: number, now: number): SpeechFollow {
  if (!follow.anchor) return follow;
  const step = stepSpeech(follow.cursor, follow.anchor, target, 'partial', now);
  const cursor = step.matched && step.value === target ? step.cursor : sealSpeech(follow.cursor, follow.anchor, now);
  return { cursor, anchor: '' };
}

function shouldDisarm(anchor: string, before: SpeechCursor, step: SpeechStep): boolean {
  if (step.value !== null || !step.heard) return false;
  if (anchor && step.heard === anchor) return false;
  if (step.cursor.suppressText && step.heard === step.cursor.suppressText) return false;
  const revision =
    before.taken.length > 0 &&
    step.cursor.taken === before.taken &&
    step.heard !== before.taken &&
    !step.heard.startsWith(`${before.taken} `);
  if (revision) return false;
  return anchor !== '';
}
