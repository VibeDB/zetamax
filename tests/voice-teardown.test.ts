/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { VoiceInput } from '../src/voice';
import type { VoiceSession } from '../src/voice';

describe('voice session teardown', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.resetModules();
    vi.doUnmock('../src/voice-audio');
    vi.doUnmock('@huggingface/transformers');
  });

  it('stops the open session and ignores a later transcript', async () => {
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    let stops = 0;
    const opened: { host: { onTranscript(text: string, phase: 'partial' | 'final'): void } | null } = {
      host: null,
    };
    const session: VoiceSession = {
      start: async () => undefined,
      reset: () => undefined,
      stop: () => {
        stops += 1;
      },
    };
    const accepted: number[] = [];
    const voice = new VoiceInput(
      () => undefined,
      () => undefined,
      (value) => accepted.push(value),
      () => undefined,
      () => ({ deepgram: '', openai: '' }),
      async (_engine, host) => {
        opened.host = host;
        return session;
      },
    );
    voice.setEnabled(true, false);
    await voice.start(4);
    voice.stop();
    expect(stops).toBe(1);
    opened.host?.onTranscript('quatre', 'final');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(accepted).toEqual([]);
    vi.unstubAllGlobals();
  });

  it('closes Whisper audio when the session stops', async () => {
    const stopped = { tap: 0, mic: 0, segmenter: 0 };
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)', maxTouchPoints: 0 });
    vi.doMock('../src/voice-audio', () => ({
      createSpeechSegmenter: async () => ({
        push() {},
        reset() {},
        stop() {
          stopped.segmenter += 1;
        },
      }),
      startMicTap: async () => ({
        mic: {
          stop: async () => {
            stopped.mic += 1;
          },
        },
        tap: {
          stop() {
            stopped.tap += 1;
          },
        },
      }),
    }));
    vi.doMock('@huggingface/transformers', () => ({
      env: {
        allowLocalModels: false,
        useBrowserCache: true,
        backends: { onnx: { wasm: { numThreads: 1, wasmPaths: '' } } },
      },
      pipeline: async () => async () => ({ text: '' }),
    }));

    const { WhisperSession } = await import('../src/voice-whisper');
    const session = new WhisperSession(
      { onTranscript() {}, onStatus() {} },
      new AbortController().signal,
    );
    await session.start();
    session.stop();
    session.stop();
    expect(stopped).toEqual({ tap: 1, mic: 1, segmenter: 1 });
  });
});
