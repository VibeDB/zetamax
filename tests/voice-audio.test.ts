import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { serializeHistory } from '../src/history';
import { SETTINGS_KEY, defaultSettings, loadSettings, saveSettings, stableSettingsJson } from '../src/settings';
import {
  applyDeepgramTranscript,
  cloudVoiceError,
  deepgramCloseKind,
  deepgramListenUrl,
  deepgramProtocols,
  emptyDeepgramUtterance,
  FRENCH_NUMBER_KEYTERMS,
  openaiFailureKind,
  openaiProtocols,
  openaiSessionUpdate,
} from '../src/voice-cloud';
import {
  PCM_FRAME_SAMPLES,
  PCM_RATE,
  PCM_WORKLET,
  createEnergySegmenter,
  floatToInt16,
  int16ToBase64,
  isMobileBrowser,
  resampleLinear,
  rms,
  voiceAsset,
  whisperRuntime,
} from '../src/voice-pcm';
import { loadVoiceKeys, loadVoicePrefs, saveVoiceKey, saveVoicePrefs, VOICE_KEYS_KEY, VOICE_PREFS_KEY } from '../src/voice-prefs';
import type { SessionRecord } from '../src/types';

describe('voice preferences stay out of drills', () => {
  it('stores the engine and API keys apart from settings and history', () => {
    const storage = memory();
    const settings = defaultSettings();
    saveSettings(storage, settings);
    saveVoicePrefs(storage, { engine: 'deepgram' });
    saveVoiceKey(storage, 'deepgram', 'dg-test-secret');
    saveVoiceKey(storage, 'openai', 'sk-test-secret');
    saveVoiceKey(storage, 'deepgram', '');
    saveVoiceKey(storage, 'openai', '  ');
    expect(storage.getItem(VOICE_KEYS_KEY)).toBeNull();
    saveVoiceKey(storage, 'deepgram', 'dg-test-secret');
    saveVoiceKey(storage, 'openai', 'sk-test-secret');

    expect(loadVoicePrefs(storage)).toEqual({ engine: 'deepgram' });
    expect(loadVoiceKeys(storage)).toEqual({ deepgram: 'dg-test-secret', openai: 'sk-test-secret' });
    expect(stableSettingsJson(loadSettings(storage))).toBe(stableSettingsJson(settings));
    expect(storage.getItem(SETTINGS_KEY)).not.toContain('dg-test-secret');
    expect(storage.getItem(SETTINGS_KEY)).not.toContain('sk-test-secret');
    expect(storage.getItem(VOICE_PREFS_KEY)).not.toContain('secret');

    const exported = serializeHistory([session(loadSettings(storage))]);
    expect(exported).not.toContain('dg-test-secret');
    expect(exported).not.toContain('sk-test-secret');
    expect(exported).not.toContain('deepgram');
    expect(exported).not.toContain(VOICE_KEYS_KEY);
    const keys = storage.getItem(VOICE_KEYS_KEY) ?? '';
    expect(keys).toContain('dg-test-secret');
    expect(keys).toContain('sk-test-secret');
  });

  it('falls back when the saved engine is not one of the four', () => {
    const storage = memory({ [VOICE_PREFS_KEY]: JSON.stringify({ engine: 'cloud' }) });
    expect(loadVoicePrefs(storage).engine).toBe('whisper');
    expect(loadVoiceKeys(memory({ [VOICE_KEYS_KEY]: '{' }))).toEqual({ deepgram: '', openai: '' });
  });
});

describe('pcm and energy VAD', () => {
  it('converts and resamples mono pcm', () => {
    expect(floatToInt16(new Float32Array([0, 1, -1]))).toEqual(new Int16Array([0, 32767, -32768]));
    const tone = new Float32Array(480);
    tone.fill(0.5);
    const down = resampleLinear(tone, 48000, 16000);
    expect(down.length).toBe(160);
    expect(down[0]).toBeCloseTo(0.5);
    expect(down[down.length - 1]).toBeCloseTo(0.5);
    const up = resampleLinear(new Float32Array(160).fill(0.25), PCM_RATE, 24000);
    expect(up.length).toBe(240);
    expect(rms(new Float32Array([0.3, -0.3]))).toBeCloseTo(0.3);
    const encoded = int16ToBase64(floatToInt16(new Float32Array([0.5, -0.5])));
    expect(encoded.length % 4).toBe(0);
    expect(atob(encoded).length).toBe(4);
  });

  it('cuts an utterance on silence and drops a short blip', () => {
    const segmenter = createEnergySegmenter({
      sampleRate: 16000,
      frameSamples: 160,
      threshold: 0.05,
      redemptionMs: 20,
      preSpeechPadMs: 10,
      minSpeechMs: 30,
    });
    expect(segmenter.push(tone(160, 0)).length).toBe(0);
    const early = segmenter.push(tone(480, 0.4));
    expect(early.length).toBe(0);
    const done = segmenter.push(tone(480, 0));
    expect(done.length).toBe(1);
    expect(done[0]?.some((sample) => sample > 0.2)).toBe(true);

    const blip = createEnergySegmenter({
      sampleRate: 16000,
      frameSamples: 160,
      threshold: 0.05,
      redemptionMs: 20,
      preSpeechPadMs: 0,
      minSpeechMs: 40,
    });
    blip.push(tone(160, 0.5));
    expect(blip.push(tone(480, 0)).length).toBe(0);
    blip.push(tone(800, 0.5));
    blip.reset();
    expect(blip.push(tone(480, 0)).length).toBe(0);
  });

  it('points wasm and worklet assets at the site base', () => {
    expect(voiceAsset('vad/silero_vad_v5.onnx', '/zetamax/')).toBe('/zetamax/vad/silero_vad_v5.onnx');
    expect(voiceAsset('whisper/ort-wasm-simd-threaded.jsep.wasm', '/zetamax/')).toBe(
      '/zetamax/whisper/ort-wasm-simd-threaded.jsep.wasm',
    );
    expect(voiceAsset(PCM_WORKLET)).toBe('/zetamax/pcm-capture.worklet.js');
    expect(PCM_FRAME_SAMPLES).toBe(512);
    const worklet = readFileSync('public/pcm-capture.worklet.js', 'utf8');
    expect(worklet).toContain("registerProcessor('pcm-capture'");
    expect(worklet).not.toContain('SharedArrayBuffer');
    expect(worklet).not.toContain('ScriptProcessor');
  });

  it('keeps zero samples while the capture worklet resamples', () => {
    const frames = resampleWorklet(new Float32Array([0, 0.8, 0, 0.8, 0, 0.8, 0, 0.8]), {
      sampleRate: 24000,
      targetRate: 16000,
      frameSamples: 4,
    });
    expect(frames.length).toBeGreaterThan(0);
    const samples = frames.flatMap((frame) => [...frame]);
    // 24 kHz to 16 kHz steps by 1.5: 0, then halfway from 0.8 toward a true 0.
    expect(samples[0]).toBe(0);
    expect(samples[1]).toBeCloseTo(0.4);
    expect(samples[2]).toBeCloseTo(0.8);
    expect(samples[3]).toBeCloseTo(0.4);
    expect(samples.includes(0)).toBe(true);
  });
});

describe('engine wire format', () => {
  it('selects Whisper small on desktop WebGPU and base otherwise', () => {
    expect(whisperRuntime({ mobile: false, webgpu: true })).toEqual({
      model: 'onnx-community/whisper-small',
      device: 'webgpu',
    });
    expect(whisperRuntime({ mobile: false, webgpu: false }).model).toBe('onnx-community/whisper-base');
    expect(whisperRuntime({ mobile: true, webgpu: true })).toEqual({
      model: 'onnx-community/whisper-base',
      device: 'wasm',
    });
    expect(isMobileBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', 0)).toBe(true);
    expect(isMobileBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X) AppleWebKit/605', 5)).toBe(true);
    expect(isMobileBrowser('Mozilla/5.0 (X11; Linux x86_64)', 0)).toBe(false);
  });

  it('builds the Deepgram Nova-3 socket and folds final segments', () => {
    const url = new URL(deepgramListenUrl().replace('wss://', 'https://'));
    expect(url.pathname).toBe('/v1/listen');
    expect(url.searchParams.get('model')).toBe('nova-3');
    expect(url.searchParams.get('language')).toBe('fr');
    expect(url.searchParams.get('smart_format')).toBe('true');
    expect(url.searchParams.get('interim_results')).toBe('true');
    expect(url.searchParams.get('encoding')).toBe('linear16');
    expect(url.searchParams.get('sample_rate')).toBe('16000');
    expect(url.searchParams.get('channels')).toBe('1');
    expect(url.searchParams.get('endpointing')).toBe('300');
    expect(url.searchParams.getAll('keyterm')).toEqual([...FRENCH_NUMBER_KEYTERMS]);
    expect(deepgramProtocols('secret')).toEqual(['token', 'secret']);

    const interim = applyDeepgramTranscript(emptyDeepgramUtterance(), 'quatre', false, false);
    expect(interim.emit).toEqual({ text: 'quatre', phase: 'partial' });
    const part = applyDeepgramTranscript(interim.state, 'quatre-vingts', true, false);
    expect(part.emit?.phase).toBe('partial');
    const next = applyDeepgramTranscript(part.state, 'quatorze', false, false);
    expect(next.emit?.text).toBe('quatre-vingts quatorze');
    const end = applyDeepgramTranscript(next.state, 'quatorze', true, true);
    expect(end.emit).toEqual({ text: 'quatre-vingts quatorze', phase: 'final' });
    expect(end.state.parts).toEqual([]);
    expect(deepgramCloseKind(1000, '')).toBe('ok');
    expect(deepgramCloseKind(1008, '')).toBe('key');
    expect(deepgramCloseKind(1006, 'network')).toBe('network');
    expect(cloudVoiceError('Deepgram', 'missing')).toContain('API key');
    expect(cloudVoiceError('Deepgram', 'key')).toContain('rejected');
    expect(cloudVoiceError('Deepgram', 'other')).toBe('Deepgram could not transcribe. You can still type.');
    expect(cloudVoiceError('Deepgram', 'other')).not.toContain('upstream');
  });

  it('configures OpenAI realtime transcription at 24 kHz', () => {
    expect(openaiProtocols('sk-test')).toEqual(['realtime', 'openai-insecure-api-key.sk-test']);
    const update = openaiSessionUpdate();
    expect(update.type).toBe('session.update');
    expect(update.session.type).toBe('transcription');
    expect(update.session.audio.input.format).toEqual({ type: 'audio/pcm', rate: 24000 });
    expect(update.session.audio.input.transcription).toMatchObject({
      model: 'gpt-4o-transcribe',
      language: 'fr',
    });
    expect(update.session.audio.input.transcription.prompt).toContain('quatre-vingt-quatorze');
    expect(update.session.audio.input.turn_detection).toEqual({ type: 'server_vad', silence_duration_ms: 350 });
    expect(openaiFailureKind('invalid_api_key', 'bad')).toBe('key');
    expect(openaiFailureKind('', 'connection timed out')).toBe('network');
    expect(openaiFailureKind('', 'bad audio')).toBe('other');
  });
});

function tone(length: number, amplitude: number): Float32Array {
  return new Float32Array(length).fill(amplitude);
}

function resampleWorklet(
  input: Float32Array,
  options: { sampleRate: number; targetRate: number; frameSamples: number },
): Float32Array[] {
  const frames: Float32Array[] = [];
  class AudioWorkletProcessor {
    port = {
      postMessage: (data: Float32Array) => {
        frames.push(Float32Array.from(data));
      },
    };
  }
  type WorkletProcessor = new (init: { processorOptions: { targetRate: number; frameSamples: number } }) => {
    process: (inputs: Float32Array[][], outputs: Float32Array[][]) => boolean;
  };
  const registered: { ctor: WorkletProcessor | null } = { ctor: null };
  const registerProcessor = (_name: string, ctor: WorkletProcessor) => {
    registered.ctor = ctor;
  };
  const source = readFileSync('public/pcm-capture.worklet.js', 'utf8');
  const load = new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', source);
  load(AudioWorkletProcessor, registerProcessor, options.sampleRate);
  if (!registered.ctor) throw new Error('The PCM worklet did not register.');
  const processor = new registered.ctor({
    processorOptions: { targetRate: options.targetRate, frameSamples: options.frameSamples },
  });
  processor.process([[input]], [[new Float32Array(input.length)]]);
  return frames;
}

function session(settings: SessionRecord['settings']): SessionRecord {
  return {
    id: 'voice-isolation',
    date: '2026-12-22T00:00:00.000Z',
    mode: settings.mode,
    settings,
    score: 1,
    durationSec: settings.durationSec,
    elapsedMs: 120000,
    completed: true,
    questions: [{ problem: '2 + 2', operation: 'add', timeMs: 500, answer: 4 }],
  };
}

function memory(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => data.delete(key),
    setItem: (key, value) => data.set(key, value),
  };
}
