import { describe, expect, it, vi } from 'vitest';
import { VoiceInput } from '../src/voice';
import type { VoiceSession, VoiceSessionHost } from '../src/voice';

describe('VoiceInput start while opening', () => {
  it('applies the latest target after an in-flight open settles', async () => {
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    let release: (() => void) | undefined;
    const opening = new Promise<void>((resolve) => {
      release = resolve;
    });
    const opened: { host: VoiceSessionHost | null } = { host: null };
    const started: number[] = [];
    const session: VoiceSession = {
      start: async () => {
        started.push(1);
      },
      reset: () => undefined,
      stop: () => undefined,
    };
    const accepted: number[] = [];
    const voice = new VoiceInput(
      () => undefined,
      () => undefined,
      (value) => accepted.push(value),
      () => undefined,
      () => ({ deepgram: '', openai: '' }),
      async (_engine, next) => {
        opened.host = next;
        await opening;
        return session;
      },
    );
    voice.setEnabled(true, false);
    const first = voice.start(12);
    await voice.start(15);
    release?.();
    await first;
    expect(started).toEqual([1]);
    if (!opened.host) throw new Error('Voice session did not open.');
    opened.host.onTranscript('quinze', 'final');
    await vi.waitFor(() => expect(accepted).toEqual([15]), { timeout: 3000 });
    voice.stop();
    vi.unstubAllGlobals();
  });

  it('drops a queued target when stop runs before opening settles', async () => {
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    let release: (() => void) | undefined;
    const opening = new Promise<void>((resolve) => {
      release = resolve;
    });
    let starts = 0;
    const session: VoiceSession = {
      start: async () => {
        starts += 1;
      },
      reset: () => undefined,
      stop: () => undefined,
    };
    const voice = new VoiceInput(
      () => undefined,
      () => undefined,
      () => undefined,
      () => undefined,
      () => ({ deepgram: '', openai: '' }),
      async () => {
        await opening;
        return session;
      },
    );
    voice.setEnabled(true, false);
    const first = voice.start(12);
    await voice.start(15);
    voice.stop();
    release?.();
    await first;
    expect(starts).toBe(0);
    vi.unstubAllGlobals();
  });

  it('starts the newer target after stop interrupts an in-flight open', async () => {
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    const releases: Array<() => void> = [];
    let opens = 0;
    const opened: { host: VoiceSessionHost | null } = { host: null };
    const session: VoiceSession = {
      start: async () => undefined,
      reset: () => undefined,
      stop: () => undefined,
    };
    const accepted: number[] = [];
    const voice = new VoiceInput(
      () => undefined,
      () => undefined,
      (value) => accepted.push(value),
      () => undefined,
      () => ({ deepgram: '', openai: '' }),
      async (_engine, next) => {
        opened.host = next;
        opens += 1;
        await new Promise<void>((resolve) => {
          releases.push(resolve);
        });
        return session;
      },
    );
    voice.setEnabled(true, false);
    const first = voice.start(12);
    await vi.waitFor(() => expect(opens).toBe(1));
    voice.stop();
    const second = voice.start(15);
    await vi.waitFor(() => expect(opens).toBe(2));
    releases[0]?.();
    releases[1]?.();
    await first;
    await second;
    if (!opened.host) throw new Error('Voice session did not open.');
    opened.host.onTranscript('quinze', 'final');
    await vi.waitFor(() => expect(accepted).toEqual([15]), { timeout: 3000 });
    voice.stop();
    vi.unstubAllGlobals();
  });
});
