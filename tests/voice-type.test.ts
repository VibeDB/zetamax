import { describe, expect, it } from 'vitest';
import { canonicalTranscript, sealSpeech } from '../src/french';
import {
  answerTone,
  commitFollow,
  emptyFollow,
  followSpeech,
  PartialSpeech,
  SpokenDigits,
  VOICE_CORRECT_MS,
  VOICE_DIGIT_MS,
  VOICE_PARTIAL_MS,
  VOICE_SETTLE_MS,
} from '../src/voice-type';
import type { AnswerTone, SpeechFollow } from '../src/voice-type';

interface Clock {
  now: number;
  advance(ms: number): void;
  pending(): number;
}

function clock(): Clock & {
  schedule: (fn: () => void, ms: number) => number;
  cancel: (id: number) => void;
} {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    get now() {
      return now;
    },
    schedule(fn, ms) {
      const id = nextId;
      nextId += 1;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    cancel(id) {
      timers.delete(id);
    },
    pending() {
      return timers.size;
    },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        let next: { id: number; at: number; fn: () => void } | null = null;
        for (const [id, timer] of timers) {
          if (timer.at <= end && (next === null || timer.at < next.at)) next = { id, ...timer };
        }
        if (!next) break;
        timers.delete(next.id);
        now = next.at;
        next.fn();
      }
      now = end;
    },
  };
}

function typer() {
  const painted: string[] = [];
  const commits: number[] = [];
  const time = clock();
  const digits = new SpokenDigits(
    (text) => painted.push(text),
    (value) => commits.push(value),
    (fn, ms) => time.schedule(fn, ms),
    (id) => time.cancel(id),
  );
  return { digits, painted, commits, time };
}

describe('spoken digits', () => {
  it('types each character after a short delay and checks only after the pause', () => {
    const { digits, painted, commits, time } = typer();
    digits.offer(42);
    expect(painted).toEqual(['']);
    expect(commits).toEqual([]);

    time.advance(VOICE_DIGIT_MS - 1);
    expect(painted).toEqual(['']);
    time.advance(1);
    expect(painted).toEqual(['', '4']);

    time.advance(VOICE_DIGIT_MS);
    expect(painted).toEqual(['', '4', '42']);
    expect(commits).toEqual([]);

    time.advance(VOICE_SETTLE_MS - 1);
    expect(commits).toEqual([]);
    time.advance(1);
    expect(commits).toEqual([42]);
    expect(time.pending()).toBe(0);
  });

  it('types a leading minus before the digits', () => {
    const { digits, painted, commits, time } = typer();
    digits.offer(-12);
    time.advance(VOICE_DIGIT_MS);
    expect(painted.at(-1)).toBe('-');
    time.advance(VOICE_DIGIT_MS);
    expect(painted.at(-1)).toBe('-1');
    time.advance(VOICE_DIGIT_MS);
    expect(painted.at(-1)).toBe('-12');
    time.advance(VOICE_SETTLE_MS - 1);
    expect(commits).toEqual([]);
    time.advance(1);
    expect(commits).toEqual([-12]);
  });

  it('does not restart the pause when the same number is heard again', () => {
    const { digits, painted, commits, time } = typer();
    digits.offer(40);
    time.advance(VOICE_DIGIT_MS * 2);
    expect(painted.at(-1)).toBe('40');
    digits.offer(40);
    time.advance(VOICE_SETTLE_MS);
    expect(commits).toEqual([40]);
    expect(painted).toEqual(['', '4', '40']);
  });

  it('lets a longer number replace a prefix before that prefix is checked', () => {
    const { digits, painted, commits, time } = typer();
    digits.offer(40);
    digits.offer(42);
    time.advance(VOICE_DIGIT_MS * 2 + VOICE_SETTLE_MS);
    expect(painted).not.toContain('40');
    expect(painted.at(-1)).toBe('42');
    expect(commits).toEqual([42]);
  });

  it('keeps a digit already on screen when the new number extends it', () => {
    const { digits, painted, commits, time } = typer();
    digits.offer(40);
    time.advance(VOICE_DIGIT_MS);
    expect(painted.at(-1)).toBe('4');
    const shown = painted.length;
    digits.offer(42);
    expect(painted).toHaveLength(shown);
    expect(painted).not.toContain('40');
    time.advance(VOICE_DIGIT_MS);
    expect(painted.at(-1)).toBe('42');
    time.advance(VOICE_SETTLE_MS);
    expect(commits).toEqual([42]);
  });

  it('replaces a settled wrong number and checks the new one', () => {
    const { digits, painted, commits, time } = typer();
    digits.offer(12);
    time.advance(VOICE_DIGIT_MS * 2 + VOICE_SETTLE_MS);
    expect(commits).toEqual([12]);
    digits.offer(15);
    expect(painted.at(-1)).toBe('');
    time.advance(VOICE_DIGIT_MS * 2 + VOICE_SETTLE_MS);
    expect(painted.at(-1)).toBe('15');
    expect(commits).toEqual([12, 15]);
    expect(painted.join(' ')).not.toContain('121');
  });

  it('drops a pending type when the keyboard takes over', () => {
    const { digits, painted, commits, time } = typer();
    digits.offer(42);
    time.advance(VOICE_DIGIT_MS);
    expect(painted.at(-1)).toBe('4');
    const shown = painted.length;
    digits.stop();
    time.advance(VOICE_DIGIT_MS + VOICE_SETTLE_MS + 1000);
    expect(painted).toHaveLength(shown);
    expect(commits).toEqual([]);
    expect(time.pending()).toBe(0);
  });

  it('drops a pending check when the drill stops, and the next question can type again', () => {
    const { digits, painted, commits, time } = typer();
    digits.offer(12);
    time.advance(VOICE_DIGIT_MS * 2);
    expect(painted.at(-1)).toBe('12');
    digits.stop();
    time.advance(VOICE_SETTLE_MS + 1000);
    expect(commits).toEqual([]);
    expect(time.pending()).toBe(0);

    digits.offer(12);
    time.advance(VOICE_DIGIT_MS * 2 + VOICE_SETTLE_MS);
    expect(commits).toEqual([12]);
  });
});

describe('spoken answer follow-up', () => {
  interface Session {
    follow: SpeechFollow;
    target: number;
    accepted: number[];
    rejected: number[];
    painted: string[];
    tone: AnswerTone;
    digits: SpokenDigits;
    time: Clock;
    hear(raw: string, phase?: 'partial' | 'final'): void;
    holdKeyboard(raw: string): void;
    halt(): void;
  }

  function session(target: number): Session {
    const time = clock();
    const painted: string[] = [];
    const accepted: number[] = [];
    const rejected: number[] = [];
    let tone: AnswerTone = 'none';
    const state: { follow: SpeechFollow; target: number } = { follow: emptyFollow(), target };
    const digits = new SpokenDigits(
      (text) => painted.push(text),
      (value) => {
        if (value !== state.target) {
          rejected.push(value);
          return;
        }
        state.follow = commitFollow(state.follow, state.target, time.now);
        state.follow = { cursor: state.follow.cursor, anchor: '' };
        accepted.push(value);
        digits.stop();
      },
      (fn, ms) => time.schedule(fn, ms),
      (id) => time.cancel(id),
      (next) => {
        tone = next;
      },
      () => state.target,
    );
    const gate = new PartialSpeech(
      (value) => digits.offer(value),
      (fn, ms) => time.schedule(fn, ms),
      (id) => time.cancel(id),
      () => digits.abandon(),
    );
    return {
      get follow() {
        return state.follow;
      },
      get target() {
        return state.target;
      },
      set target(value: number) {
        state.target = value;
        gate.cancel();
        digits.stop();
        state.follow = { cursor: state.follow.cursor, anchor: '' };
      },
      accepted,
      rejected,
      painted,
      get tone() {
        return tone;
      },
      digits,
      time,
      hear(raw, phase = 'partial') {
        if (phase === 'partial' && !canonicalTranscript(raw)) {
          gate.pause();
          return;
        }
        const step = followSpeech(state.follow, raw, state.target, phase, time.now);
        state.follow = step.follow;
        if (step.value !== null) gate.submit(step.value, step.follow.anchor, phase);
        else if (step.disarm) {
          gate.cancel();
          digits.stop();
        }
      },
      holdKeyboard(raw: string) {
        gate.cancel();
        digits.stop();
        state.follow = { cursor: sealSpeech(state.follow.cursor, raw, time.now), anchor: '' };
      },
      halt() {
        gate.cancel();
        digits.stop();
      },
    };
  }

  it('types a compound number once and does not check the prefix', () => {
    const run = session(42);
    run.hear('quarante');
    run.time.advance(VOICE_DIGIT_MS);
    expect(run.painted).toEqual([]);
    run.hear('quarante deux');
    run.time.advance(VOICE_DIGIT_MS * 2 + VOICE_CORRECT_MS);
    expect(run.painted).not.toContain('40');
    expect(run.accepted).toEqual([42]);
    expect(run.rejected).toEqual([]);
  });

  it('does not accept a prefix that matches when the phrase keeps growing', () => {
    const run = session(40);
    run.hear('quarante');
    run.time.advance(VOICE_DIGIT_MS);
    run.hear('quarante deux');
    run.time.advance(VOICE_DIGIT_MS * 3 + VOICE_SETTLE_MS);
    expect(run.accepted).toEqual([]);
    expect(run.rejected).toEqual([42]);
  });

  it('accepts the prefix once the pause elapses without a longer number', () => {
    const run = session(40);
    run.hear('quarante');
    run.time.advance(VOICE_PARTIAL_MS - 1);
    run.hear('quarante');
    expect(run.painted).toEqual([]);
    run.time.advance(1 + VOICE_DIGIT_MS * 2 + VOICE_CORRECT_MS);
    expect(run.accepted).toEqual([40]);
  });

  it('types a growable one-word answer after the partial settles, without a final result', () => {
    const run = session(7);
    run.hear('sept');
    run.time.advance(VOICE_PARTIAL_MS - 1);
    expect(run.painted).toEqual([]);
    expect(run.accepted).toEqual([]);
    run.time.advance(1 + VOICE_DIGIT_MS + VOICE_CORRECT_MS);
    expect(run.painted.at(-1)).toBe('7');
    expect(run.accepted).toEqual([7]);
  });

  it('cancels a prefix that stopped being a complete number', () => {
    const run = session(21);
    run.hear('vingt');
    run.time.advance(VOICE_DIGIT_MS * 2);
    expect(run.painted).toEqual([]);
    run.hear('vingt et');
    run.time.advance(VOICE_PARTIAL_MS + 1000);
    expect(run.accepted).toEqual([]);
    expect(run.rejected).toEqual([]);
    run.hear('vingt et un');
    run.time.advance(VOICE_DIGIT_MS * 2 + VOICE_CORRECT_MS);
    expect(run.accepted).toEqual([21]);
  });

  it('shows a wrong number, then replaces it when a correction arrives', () => {
    const run = session(15);
    run.hear('douze');
    run.time.advance(VOICE_DIGIT_MS * 2 + VOICE_SETTLE_MS);
    expect(run.rejected).toEqual([12]);
    expect(run.accepted).toEqual([]);
    run.hear('quinze');
    run.time.advance(VOICE_DIGIT_MS * 2 + VOICE_CORRECT_MS);
    expect(run.painted.at(-1)).toBe('15');
    expect(run.accepted).toEqual([15]);
  });

  it('does not carry a committed answer onto the next question', () => {
    const run = session(42);
    run.hear('quarante deux');
    run.time.advance(VOICE_DIGIT_MS * 2 + VOICE_CORRECT_MS);
    expect(run.accepted).toEqual([42]);
    run.target = 7;
    run.hear('quarante deux');
    run.time.advance(VOICE_DIGIT_MS * 2 + VOICE_CORRECT_MS);
    expect(run.accepted).toEqual([42]);
    expect(run.rejected).toEqual([]);
    run.hear('quarante deux sept');
    run.time.advance(VOICE_DIGIT_MS + VOICE_CORRECT_MS);
    expect(run.accepted).toEqual([42, 7]);
  });

  it('turns green once a correct spoken number is fully typed, before the drill advances', () => {
    const run = session(42);
    run.hear('quarante deux');
    run.time.advance(VOICE_DIGIT_MS);
    expect(run.painted.at(-1)).toBe('4');
    expect(run.tone).toBe('none');

    run.time.advance(VOICE_DIGIT_MS);
    expect(run.painted.at(-1)).toBe('42');
    expect(run.tone).toBe('correct');
    expect(run.accepted).toEqual([]);

    run.hear('quarante deux');
    expect(run.tone).toBe('correct');
    run.time.advance(VOICE_CORRECT_MS - 1);
    expect(run.tone).toBe('correct');
    expect(run.accepted).toEqual([]);

    run.time.advance(1);
    expect(run.accepted).toEqual([42]);
    expect(run.tone).toBe('none');
  });

  it('turns red once a wrong spoken number is fully typed, and keeps it after the pause', () => {
    const run = session(15);
    run.hear('douze');
    run.time.advance(VOICE_DIGIT_MS);
    expect(run.painted.at(-1)).toBe('1');
    expect(run.tone).toBe('none');

    run.time.advance(VOICE_DIGIT_MS);
    expect(run.painted.at(-1)).toBe('12');
    expect(run.tone).toBe('wrong');
    expect(run.rejected).toEqual([]);

    run.time.advance(VOICE_SETTLE_MS);
    expect(run.rejected).toEqual([12]);
    expect(run.tone).toBe('wrong');

    run.hear('douze');
    expect(run.tone).toBe('wrong');
    expect(run.painted.at(-1)).toBe('12');
  });

  it('stays plain while a matching prefix is only the start of a longer spoken number', () => {
    const run = session(4);
    run.hear('quarante deux');
    run.time.advance(VOICE_DIGIT_MS);
    expect(run.painted.at(-1)).toBe('4');
    expect(run.tone).toBe('none');

    run.hear('quatre');
    expect(run.tone).toBe('none');
    expect(run.accepted).toEqual([]);
    run.time.advance(VOICE_PARTIAL_MS - 1);
    expect(run.accepted).toEqual([]);
    run.time.advance(1 + VOICE_DIGIT_MS);
    expect(run.painted.at(-1)).toBe('4');
    expect(run.tone).toBe('correct');
    run.time.advance(VOICE_CORRECT_MS - 1);
    expect(run.accepted).toEqual([]);
    run.time.advance(1);
    expect(run.accepted).toEqual([4]);
    expect(run.tone).toBe('none');
  });

  it('clears the tint as soon as a correction starts, before the new digits appear', () => {
    const run = session(15);
    run.hear('douze');
    run.time.advance(VOICE_DIGIT_MS * 2);
    expect(run.tone).toBe('wrong');

    run.hear('quinze');
    expect(run.tone).toBe('none');
    expect(run.painted.at(-1)).toBe('');

    run.time.advance(VOICE_DIGIT_MS);
    expect(run.painted.at(-1)).toBe('1');
    expect(run.tone).toBe('none');
    run.time.advance(VOICE_DIGIT_MS);
    expect(run.painted.at(-1)).toBe('15');
    expect(run.tone).toBe('correct');
    expect(run.accepted).toEqual([]);
  });

  it('clears a finished tint when the same breath extends the number', () => {
    const run = session(200);
    run.hear('quinze');
    run.time.advance(VOICE_DIGIT_MS * 2);
    expect(run.painted.at(-1)).toBe('15');
    expect(run.tone).toBe('wrong');

    run.hear('deux cents');
    expect(run.tone).toBe('none');
    expect(run.painted.at(-1)).toBe('');
    expect(run.painted).not.toContain('200');

    run.time.advance(VOICE_PARTIAL_MS - 1);
    expect(run.accepted).toEqual([]);
    expect(run.rejected).toEqual([]);
    run.time.advance(1 + VOICE_DIGIT_MS * 3 + VOICE_CORRECT_MS);
    expect(run.painted).toContain('200');
    expect(run.accepted).toEqual([200]);
    expect(run.tone).toBe('none');
  });

  it('does not highlight keyboard input, and clears a voice tint when typing starts', () => {
    expect(answerTone('keyboard', 'ready', 15, 15)).toBe('none');
    expect(answerTone('keyboard', 'typing', 1, 15)).toBe('none');
    expect(answerTone('voice', 'typing', 15, 15)).toBe('none');

    const run = session(15);
    run.hear('douze');
    run.time.advance(VOICE_DIGIT_MS * 2 + VOICE_SETTLE_MS);
    expect(run.tone).toBe('wrong');
    run.holdKeyboard('douze');
    expect(run.tone).toBe('none');
    expect(run.rejected).toEqual([12]);
    run.time.advance(VOICE_DIGIT_MS * 2 + VOICE_SETTLE_MS);
    expect(run.tone).toBe('none');
    expect(run.accepted).toEqual([]);
  });

  it('clears the tint on restart and can color the next spoken answer', () => {
    const run = session(12);
    run.hear('douze');
    run.time.advance(VOICE_DIGIT_MS * 2);
    expect(run.tone).toBe('correct');
    expect(run.accepted).toEqual([]);

    run.target = 7;
    expect(run.tone).toBe('none');
    run.time.advance(VOICE_SETTLE_MS + 1000);
    expect(run.accepted).toEqual([]);
    expect(run.tone).toBe('none');

    run.hear('sept');
    run.time.advance(VOICE_PARTIAL_MS);
    run.time.advance(VOICE_DIGIT_MS);
    expect(run.painted.at(-1)).toBe('7');
    expect(run.tone).toBe('correct');
    expect(run.accepted).toEqual([]);
  });

  it('clears the tint when the drill stops, and does not check the paused number', () => {
    const run = session(12);
    run.hear('douze');
    run.time.advance(VOICE_DIGIT_MS * 2);
    expect(run.tone).toBe('correct');
    run.digits.stop();
    expect(run.tone).toBe('none');
    run.time.advance(VOICE_SETTLE_MS + 1000);
    expect(run.accepted).toEqual([]);
    expect(run.tone).toBe('none');
  });

  it('stops on keyboard input so the live hypothesis cannot still commit', () => {
    const run = session(42);
    run.hear('quarante deux');
    run.time.advance(VOICE_DIGIT_MS);
    run.holdKeyboard('quarante deux');
    run.time.advance(5000);
    expect(run.accepted).toEqual([]);
    run.hear('quarante deux');
    run.time.advance(VOICE_DIGIT_MS * 2 + VOICE_SETTLE_MS);
    expect(run.accepted).toEqual([]);
  });

  it('types cent onze once and never writes 100', () => {
    const run = session(111);
    run.hear('cent');
    run.time.advance(VOICE_PARTIAL_MS - 50);
    expect(run.painted).toEqual([]);
    run.hear('cent onze');
    run.time.advance(VOICE_DIGIT_MS * 3 + VOICE_CORRECT_MS);
    expect(run.painted).not.toContain('100');
    expect(run.painted).not.toContain('10');
    expect(run.painted.at(-1)).toBe('111');
    expect(run.accepted).toEqual([111]);
    expect(run.rejected).toEqual([]);
  });

  it('waits out a partial that can still grow, and does not restart when it repeats', () => {
    const run = session(100);
    run.hear('cent');
    run.time.advance(VOICE_PARTIAL_MS - 1);
    run.hear('cent');
    expect(run.painted).toEqual([]);
    expect(run.rejected).toEqual([]);
    run.time.advance(1);
    expect(run.painted).toEqual(['']);
    run.time.advance(VOICE_DIGIT_MS);
    expect(run.painted.at(-1)).toBe('1');
  });

  it('types a final result without waiting for the partial to settle', () => {
    const run = session(100);
    run.hear('cent', 'final');
    run.time.advance(VOICE_DIGIT_MS);
    expect(run.painted.at(-1)).toBe('1');
    expect(run.painted).not.toContain('100');
  });

  it('types a finished one-word answer without the partial wait', () => {
    const run = session(15);
    run.hear('quinze');
    run.time.advance(VOICE_DIGIT_MS);
    expect(run.painted.at(-1)).toBe('1');
    expect(run.tone).toBe('none');
    run.time.advance(VOICE_DIGIT_MS);
    expect(run.painted.at(-1)).toBe('15');
    expect(run.tone).toBe('correct');
    run.time.advance(VOICE_CORRECT_MS - 1);
    expect(run.accepted).toEqual([]);
    run.time.advance(1);
    expect(run.accepted).toEqual([15]);
  });

  it('types quatre vingt douze once, not the stems along the way', () => {
    const run = session(92);
    run.hear('quatre');
    run.time.advance(120);
    run.hear('quatre vingt');
    run.time.advance(120);
    expect(run.painted).toEqual([]);
    run.hear('quatre vingt douze');
    run.time.advance(VOICE_DIGIT_MS * 2 + VOICE_CORRECT_MS);
    expect(run.painted).not.toContain('4');
    expect(run.painted).not.toContain('8');
    expect(run.painted).not.toContain('80');
    expect(run.painted.at(-1)).toBe('92');
    expect(run.accepted).toEqual([92]);
  });

  it('does not advance a correct spoken answer before one second, and cancels that wait', () => {
    const run = session(42);
    run.hear('quarante deux');
    run.time.advance(VOICE_DIGIT_MS * 2);
    expect(run.tone).toBe('correct');
    expect(run.accepted).toEqual([]);
    run.time.advance(VOICE_CORRECT_MS - 1);
    expect(run.accepted).toEqual([]);
    run.hear('quinze');
    expect(run.tone).toBe('none');
    run.time.advance(VOICE_CORRECT_MS);
    expect(run.accepted).toEqual([]);

    const stopped = session(42);
    stopped.hear('quarante deux');
    stopped.time.advance(VOICE_DIGIT_MS * 2);
    expect(stopped.tone).toBe('correct');
    stopped.halt();
    stopped.time.advance(VOICE_CORRECT_MS + VOICE_PARTIAL_MS);
    expect(stopped.accepted).toEqual([]);
    expect(stopped.tone).toBe('none');
    expect(stopped.time.pending()).toBe(0);
  });

  it('drops a held partial when the keyboard takes over', () => {
    const run = session(111);
    run.hear('cent');
    run.holdKeyboard('cent');
    run.time.advance(VOICE_PARTIAL_MS + VOICE_DIGIT_MS * 3 + VOICE_CORRECT_MS);
    expect(run.painted).toEqual([]);
    expect(run.accepted).toEqual([]);
    expect(run.rejected).toEqual([]);
    expect(run.time.pending()).toBe(0);
  });

  it('types 80 from a quatre partial that Vosk later finishes as quatre-vingts', () => {
    const run = session(80);
    run.hear('quatre');
    run.time.advance(250);
    expect(run.painted).toEqual([]);
    expect(run.rejected).toEqual([]);
    run.hear('');
    run.time.advance(VOICE_PARTIAL_MS + 250);
    expect(run.painted).toEqual([]);
    run.hear('quatre-vingts', 'final');
    run.time.advance(VOICE_DIGIT_MS * 2 + VOICE_CORRECT_MS);
    expect(run.painted).not.toContain('4');
    expect(run.painted.at(-1)).toBe('80');
    expect(run.accepted).toEqual([80]);
    expect(run.rejected).toEqual([]);
  });

  it('replaces an early 4 with 80 when the compound arrives after a final prefix', () => {
    const run = session(80);
    run.hear('quatre', 'final');
    run.time.advance(VOICE_DIGIT_MS + VOICE_SETTLE_MS);
    expect(run.rejected).toEqual([4]);
    run.hear('quatre-vingts', 'final');
    run.time.advance(VOICE_DIGIT_MS * 2 + VOICE_CORRECT_MS);
    expect(run.painted.at(-1)).toBe('80');
    expect(run.accepted).toEqual([80]);
  });

  it('types 399 from the streaming partials trois, trois cent, then the full phrase', () => {
    const run = session(399);
    run.hear('trois');
    run.time.advance(250);
    expect(run.painted).toEqual([]);
    run.hear('trois cent');
    run.time.advance(VOICE_PARTIAL_MS - 50);
    expect(run.painted).toEqual([]);
    expect(run.rejected).toEqual([]);
    run.hear('trois cent quatre-vingt-dix-neuf');
    run.time.advance(VOICE_DIGIT_MS * 3 + VOICE_CORRECT_MS);
    expect(run.painted).not.toContain('300');
    expect(run.painted).not.toContain('199');
    expect(run.painted.at(-1)).toBe('399');
    expect(run.accepted).toEqual([399]);
    expect(run.rejected).toEqual([]);
  });

  it('types the first spoken answer on the next question without a repeat', () => {
    const run = session(7);
    run.hear('sept');
    run.time.advance(VOICE_PARTIAL_MS + VOICE_DIGIT_MS + VOICE_CORRECT_MS);
    expect(run.accepted).toEqual([7]);
    run.target = 15;
    run.hear('quinze');
    run.time.advance(VOICE_DIGIT_MS * 2 + VOICE_CORRECT_MS);
    expect(run.accepted).toEqual([7, 15]);
    expect(run.rejected).toEqual([]);
  });

  it('does not turn 399 into 199 when the previous answer was trois', () => {
    const run = session(3);
    run.hear('trois', 'final');
    run.time.advance(VOICE_DIGIT_MS + VOICE_CORRECT_MS);
    expect(run.accepted).toEqual([3]);
    run.target = 399;
    run.hear('trois cent quatre-vingt-dix-neuf');
    run.time.advance(VOICE_DIGIT_MS * 3 + VOICE_CORRECT_MS);
    expect(run.painted).not.toContain('199');
    expect(run.accepted).toEqual([3, 399]);
    expect(run.rejected).toEqual([]);
  });

  it('keeps 70, 71, 90, 201, and 1000 intact across growable prefixes', () => {
    const cases: Array<{ target: number; steps: Array<[string, 'partial' | 'final']> }> = [
      { target: 70, steps: [['soixante', 'partial'], ['soixante-dix', 'final']] },
      { target: 71, steps: [['soixante', 'partial'], ['soixante et', 'partial'], ['soixante et onze', 'partial']] },
      { target: 90, steps: [['quatre', 'partial'], ['quatre-vingt', 'partial'], ['quatre-vingt-dix', 'final']] },
      { target: 201, steps: [['deux', 'partial'], ['deux cent', 'partial'], ['deux cent un', 'partial']] },
      { target: 94, steps: [['quatre', 'partial'], ['', 'partial'], ['quatre-vingt-quatorze', 'partial']] },
      { target: 1000, steps: [['mille', 'final']] },
    ];
    for (const item of cases) {
      const run = session(item.target);
      for (const [text, phase] of item.steps) run.hear(text, phase);
      const digits = String(item.target).length;
      run.time.advance(VOICE_PARTIAL_MS + VOICE_DIGIT_MS * digits + VOICE_CORRECT_MS);
      expect(run.accepted, String(item.target)).toEqual([item.target]);
      expect(run.rejected, String(item.target)).toEqual([]);
    }
  });
});
