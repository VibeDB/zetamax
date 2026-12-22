import { describe, expect, it, vi } from 'vitest';
import {
  createDeepgramGate,
  createOpenAIGate,
  pushDeepgramGate,
  pushOpenAIGate,
  resetDeepgramGate,
  resetOpenAIGate,
  voskEventAccepted,
} from '../src/voice-gate';
import { VoiceInput } from '../src/voice';
import type { VoiceSession, VoiceSessionHost } from '../src/voice';

describe('stale transcripts after a question change', () => {
  it('drops a Deepgram final that belonged to the utterance open at reset', () => {
    let gate = createDeepgramGate();
    const open = pushDeepgramGate(gate, 'quarante deux', false, false);
    expect(open.emit?.text).toBe('quarante deux');
    gate = resetDeepgramGate(open.gate);
    const late = pushDeepgramGate(gate, 'quarante deux', true, true);
    expect(late.emit).toBeNull();
    const next = pushDeepgramGate(late.gate, 'quinze', true, true);
    expect(next.emit).toEqual({ text: 'quinze', phase: 'final' });
  });

  it('accepts the next Deepgram utterance when reset happens between phrases', () => {
    let gate = createDeepgramGate();
    gate = pushDeepgramGate(gate, 'douze', true, true).gate;
    gate = resetDeepgramGate(gate);
    const next = pushDeepgramGate(gate, 'sept', true, true);
    expect(next.emit).toEqual({ text: 'sept', phase: 'final' });
  });

  it('drops an OpenAI item that started before reset and keeps the next item', () => {
    let gate = createOpenAIGate();
    gate = pushOpenAIGate(gate, 'delta', 'item_old', 'douze').gate;
    gate = resetOpenAIGate(gate);
    const late = pushOpenAIGate(gate, 'completed', 'item_old', 'douze');
    expect(late.emit).toBeNull();
    const fresh = pushOpenAIGate(late.gate, 'completed', 'item_new', 'quinze');
    expect(fresh.emit).toEqual({ text: 'quinze', phase: 'final' });
  });

  it('drops a Vosk callback from the epoch that reset replaced', () => {
    expect(voskEventAccepted(1, 1, false)).toBe(true);
    expect(voskEventAccepted(1, 2, false)).toBe(false);
    expect(voskEventAccepted(2, 2, true)).toBe(false);
  });
});

describe('VoiceInput restart', () => {
  it('resets the live session instead of carrying the previous cursor into the next start', async () => {
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    let host: VoiceSessionHost | null = null;
    let resets = 0;
    const session: VoiceSession = {
      start: async () => undefined,
      reset: () => {
        resets += 1;
      },
      stop: () => undefined,
    };
    const heard: string[] = [];
    const voice = new VoiceInput(
      () => undefined,
      (text) => heard.push(text),
      () => undefined,
      () => undefined,
      () => ({ deepgram: '', openai: '' }),
      async (_engine, next) => {
        host = next;
        return session;
      },
    );
    voice.setEnabled(true, false);
    await voice.start(12);
    expect(resets).toBe(0);
    await voice.start(15);
    expect(resets).toBe(1);
    voice.setTarget(7);
    expect(resets).toBe(2);
    expect(host).not.toBeNull();
    expect(heard).toEqual([]);
    voice.stop();
    vi.unstubAllGlobals();
  });
});
