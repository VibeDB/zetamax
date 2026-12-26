/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from 'vitest';

const utterances: Array<(audio: Float32Array) => void> = [];

vi.mock('../src/voice-audio', () => ({
  createSpeechSegmenter: async (onUtterance: (audio: Float32Array) => void) => {
    utterances.push(onUtterance);
    return {
      push(): void {},
      reset(): void {},
      stop(): void {},
    };
  },
  openDenoisedMic: async () => ({
    context: {},
    output: {},
    rnnoise: false,
    stop: async () => undefined,
  }),
  tapPcm: async () => ({
    stop(): void {},
  }),
}));

describe('whisper transcripts', () => {
  afterEach(() => {
    utterances.length = 0;
    vi.unstubAllGlobals();
    vi.resetModules();
    vi.doUnmock('@huggingface/transformers');
  });

  it('emits overlapping transcripts in order and drops a stale epoch', async () => {
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64)',
      maxTouchPoints: 0,
    });
    vi.doMock('@huggingface/transformers', () => ({
      env: {
        allowLocalModels: false,
        useBrowserCache: true,
        backends: { onnx: { wasm: { numThreads: 1, wasmPaths: '' } } },
      },
      pipeline: async () => {
        return async (audio: Float32Array) => {
          const id = audio[0] ?? 0;
          const delay = id === 1 || id === 3 ? 40 : 5;
          const text = id === 1 ? 'quatre' : id === 2 ? 'cinq' : 'six';
          await new Promise((resolve) => setTimeout(resolve, delay));
          return { text };
        };
      },
    }));

    const { WhisperSession } = await import('../src/voice-whisper');
    const heard: string[] = [];
    const session = new WhisperSession({
      onTranscript: (text) => heard.push(text),
      onStatus: () => undefined,
    });
    await session.start();
    const emit = utterances[0];
    if (!emit) throw new Error('Whisper did not start a segmenter.');

    emit(new Float32Array([1]));
    emit(new Float32Array([2]));
    await vi.waitFor(() => expect(heard).toEqual(['quatre', 'cinq']));

    emit(new Float32Array([3]));
    session.reset();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(heard).toEqual(['quatre', 'cinq']);
  });
});
