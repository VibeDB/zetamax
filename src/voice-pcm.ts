/** 16 kHz mono frames. Silero v5 consumes the same size. */
export const PCM_RATE = 16000;
export const PCM_FRAME_SAMPLES = 512;

/** OpenAI Realtime transcription accepts 16-bit PCM only at 24 kHz. */
export const OPENAI_PCM_RATE = 24000;

export const PCM_WORKLET = 'pcm-capture.worklet.js';
export const RNNOISE_WORKLET = 'rnnoise-worklet.js';
export const SILERO_MODEL = 'vad/silero_vad_v5.onnx';
export const VAD_WORKLET = 'vad/vad.worklet.bundle.min.js';
export const VAD_WASM_DIR = 'vad/';
export const WHISPER_WASM_DIR = 'whisper/';

export const WHISPER_SMALL = 'onnx-community/whisper-small';
export const WHISPER_BASE = 'onnx-community/whisper-base';

export interface WhisperRuntime {
  model: typeof WHISPER_SMALL | typeof WHISPER_BASE;
  device: 'webgpu' | 'wasm';
}

export function voiceAsset(path: string, base = import.meta.env.BASE_URL): string {
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return `${prefix}${path.replace(/^\//, '')}`;
}

export function isMobileBrowser(userAgent: string, maxTouchPoints: number): boolean {
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(userAgent)) return true;
  return /Macintosh/i.test(userAgent) && maxTouchPoints > 1;
}

/** Small on desktop WebGPU. Base on CPU, or on a phone, where the small model is too heavy. */
export function whisperRuntime(input: { mobile: boolean; webgpu: boolean }): WhisperRuntime {
  if (!input.mobile && input.webgpu) return { model: WHISPER_SMALL, device: 'webgpu' };
  return { model: WHISPER_BASE, device: 'wasm' };
}

export function floatToInt16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const sample = clamp(samples[i] ?? 0);
    out[i] = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
  }
  return out;
}

export function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

export function resampleLinear(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (input.length === 0 || fromRate <= 0 || toRate <= 0) return new Float32Array();
  if (fromRate === toRate) return input.slice();
  const outLength = Math.max(1, Math.round((input.length * toRate) / fromRate));
  const out = new Float32Array(outLength);
  const scale = fromRate / toRate;
  const last = input.length - 1;
  for (let i = 0; i < outLength; i += 1) {
    const position = i * scale;
    const index = Math.min(Math.floor(position), last);
    const next = Math.min(index + 1, last);
    const frac = position - index;
    const left = input[index] ?? 0;
    const right = input[next] ?? left;
    out[i] = left + (right - left) * frac;
  }
  return out;
}

export function rms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i] ?? 0;
    sum += sample * sample;
  }
  return Math.sqrt(sum / samples.length);
}

export interface EnergyVadOptions {
  sampleRate: number;
  frameSamples: number;
  threshold: number;
  redemptionMs: number;
  preSpeechPadMs: number;
  minSpeechMs: number;
}

export interface EnergySegmenter {
  push(samples: Float32Array): Float32Array[];
  reset(): void;
}

const ENERGY_DEFAULTS: EnergyVadOptions = {
  sampleRate: PCM_RATE,
  frameSamples: PCM_FRAME_SAMPLES,
  threshold: 0.018,
  redemptionMs: 400,
  preSpeechPadMs: 240,
  minSpeechMs: 200,
};

/** RMS utterance splitter used when the Silero model cannot be loaded. */
export function createEnergySegmenter(options: Partial<EnergyVadOptions> = {}): EnergySegmenter {
  const config = { ...ENERGY_DEFAULTS, ...options };
  const redemptionFrames = Math.max(1, Math.round(msToFrames(config.redemptionMs, config)));
  const preSpeechPadFrames = Math.max(0, Math.round(msToFrames(config.preSpeechPadMs, config)));
  const minSpeechFrames = Math.max(1, Math.round(msToFrames(config.minSpeechMs, config)));
  let pending: Float32Array<ArrayBufferLike> = new Float32Array(0);
  let speaking = false;
  let speechFrames = 0;
  let redemption = 0;
  let buffer: Float32Array[] = [];

  const finish = (): Float32Array | null => {
    const frames = buffer;
    const heard = speechFrames;
    speaking = false;
    speechFrames = 0;
    redemption = 0;
    buffer = [];
    if (heard < minSpeechFrames) return null;
    return concat(frames);
  };

  return {
    push(samples: Float32Array): Float32Array[] {
      pending = concat([pending, samples]);
      const utterances: Float32Array[] = [];
      while (pending.length >= config.frameSamples) {
        const frame = pending.slice(0, config.frameSamples);
        pending = pending.slice(config.frameSamples);
        const speech = rms(frame) >= config.threshold;
        buffer.push(frame);
        if (speech) {
          speaking = true;
          speechFrames += 1;
          redemption = 0;
        } else if (speaking) {
          redemption += 1;
          if (redemption >= redemptionFrames) {
            const utterance = finish();
            if (utterance) utterances.push(utterance);
          }
        }
        if (!speaking) {
          while (buffer.length > preSpeechPadFrames) buffer.shift();
          speechFrames = 0;
        }
      }
      return utterances;
    },
    reset(): void {
      pending = new Float32Array(0);
      speaking = false;
      speechFrames = 0;
      redemption = 0;
      buffer = [];
    },
  };
}

function msToFrames(ms: number, config: EnergyVadOptions): number {
  return (ms * config.sampleRate) / 1000 / config.frameSamples;
}

function concat(chunks: Float32Array[]): Float32Array {
  let length = 0;
  for (const chunk of chunks) length += chunk.length;
  const out = new Float32Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function clamp(sample: number): number {
  if (sample > 1) return 1;
  if (sample < -1) return -1;
  return sample;
}
