import { createSpeechSegmenter, startMicTap } from './voice-audio';
import type { DenoisedMic, PcmTap, SpeechSegmenter } from './voice-audio';
import { isMobileBrowser, voiceAsset, WHISPER_BASE, WHISPER_WASM_DIR, whisperRuntime } from './voice-pcm';
import type { WhisperRuntime } from './voice-pcm';
import type { VoiceSession, VoiceSessionHost, VoiceSnapshot } from './voice';

type ModelProgress = { status?: string; progress?: number };
type Transcriber = (audio: Float32Array, options: { language: string; task: 'transcribe' }) => Promise<unknown>;

let transcriber: Transcriber | null = null;
let loading: Promise<Transcriber> | null = null;

export async function prepareWhisper(
  onStatus: (snapshot: VoiceSnapshot) => void,
  signal: AbortSignal,
): Promise<void> {
  await loadTranscriber(onStatus, signal);
  if (!signal.aborted) onStatus({ phase: 'idle', progress: null, heard: '', message: 'French model ready' });
}

export class WhisperSession implements VoiceSession {
  private epoch = 0;
  private mic: DenoisedMic | null = null;
  private tap: PcmTap | null = null;
  private segmenter: SpeechSegmenter | null = null;
  private stopped = false;
  private pending: Promise<void> = Promise.resolve();

  constructor(
    private readonly host: VoiceSessionHost,
    private readonly signal: AbortSignal,
  ) {}

  async start(): Promise<void> {
    this.stopped = false;
    await loadTranscriber((snapshot) => {
      if (!this.stopped) this.host.onStatus(snapshot);
    }, this.signal);
    if (this.stopped || this.signal.aborted) return;
    this.segmenter = await createSpeechSegmenter((audio) => {
      const epoch = this.epoch;
      this.pending = this.pending.then(() => this.transcribe(audio, epoch)).catch(() => undefined);
    });
    if (this.stopped) {
      this.segmenter.stop();
      this.segmenter = null;
      return;
    }
    const captured = await startMicTap((frame) => this.segmenter?.push(frame), () => this.stopped);
    if (!captured) return;
    this.mic = captured.mic;
    this.tap = captured.tap;
    this.host.onStatus({ phase: 'listening', progress: null, heard: '', message: 'Listening' });
  }

  reset(): void {
    this.epoch += 1;
    this.segmenter?.reset();
  }

  stop(): void {
    this.stopped = true;
    this.epoch += 1;
    this.tap?.stop();
    this.tap = null;
    this.segmenter?.stop();
    this.segmenter = null;
    const mic = this.mic;
    this.mic = null;
    if (mic) void mic.stop();
  }

  private async transcribe(audio: Float32Array, epoch: number): Promise<void> {
    if (epoch !== this.epoch || this.stopped) return;
    this.host.onStatus({ phase: 'listening', progress: null, heard: '', message: 'Transcribing…' });
    try {
      const run = await loadTranscriber(() => undefined, this.signal);
      if (epoch !== this.epoch || this.stopped) return;
      const text = readTranscript(await run(audio, { language: 'french', task: 'transcribe' })).trim();
      if (epoch !== this.epoch || this.stopped) return;
      if (!text) {
        this.host.onStatus({ phase: 'listening', progress: null, heard: '', message: 'Listening' });
        return;
      }
      this.host.onTranscript(text, 'final');
    } catch (error) {
      if (epoch !== this.epoch || this.stopped) return;
      const detail = error instanceof Error && error.message ? error.message : 'Whisper could not transcribe that.';
      const message = detail.includes('You can still type') ? detail : `${detail} You can still type.`;
      this.host.onStatus({ phase: 'error', progress: null, heard: '', message });
    }
  }
}

async function loadTranscriber(
  onStatus: (snapshot: VoiceSnapshot) => void,
  signal: AbortSignal,
): Promise<Transcriber> {
  if (transcriber) {
    if (signal.aborted) throw abortError();
    return transcriber;
  }
  if (!loading) {
    loading = (async () => {
      const runtime = whisperRuntime({
        mobile: isMobileBrowser(navigator.userAgent, navigator.maxTouchPoints ?? 0),
        webgpu: await hasWebGPU(),
      });
      try {
        return await createTranscriber(runtime, onStatus);
      } catch (error) {
        if (runtime.device !== 'webgpu') throw error;
        return createTranscriber({ model: WHISPER_BASE, device: 'wasm' }, onStatus);
      }
    })().then(
      (pipeline) => {
        transcriber = pipeline;
        loading = null;
        return pipeline;
      },
      (error: unknown) => {
        loading = null;
        throw error;
      },
    );
    void loading.catch(() => undefined);
  }
  return waitForCaller(loading, signal);
}

function waitForCaller<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(abortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) {
      onAbort();
      return;
    }
    task.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        if (signal.aborted) reject(abortError());
        else resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

function abortError(): DOMException {
  return new DOMException('Aborted', 'AbortError');
}

async function createTranscriber(runtime: WhisperRuntime, onStatus: (snapshot: VoiceSnapshot) => void): Promise<Transcriber> {
  const { pipeline, env } = await import('@huggingface/transformers');
  env.allowLocalModels = false;
  env.useBrowserCache = true;
  const wasm = env.backends.onnx.wasm;
  if (!wasm) throw new Error('The speech runtime could not be loaded.');
  wasm.numThreads = 1;
  wasm.wasmPaths = new URL(voiceAsset(WHISPER_WASM_DIR), window.location.href).href;
  onStatus({ phase: 'downloading', progress: 0, heard: '', message: 'Downloading the French model…' });
  const loaded = await pipeline('automatic-speech-recognition', runtime.model, {
    device: runtime.device,
    dtype: runtime.device === 'webgpu'
      ? { encoder_model: 'fp16', decoder_model_merged: 'q4' }
      : { encoder_model: 'q8', decoder_model_merged: 'q8' },
    progress_callback: (info: ModelProgress) => reportProgress(info, onStatus),
  });
  onStatus({ phase: 'loading', progress: null, heard: '', message: 'Loading the speech model…' });
  return loaded as Transcriber;
}

function reportProgress(info: ModelProgress, onStatus: (snapshot: VoiceSnapshot) => void): void {
  if (info.status === 'progress' && typeof info.progress === 'number') {
    const fraction = info.progress > 1 ? info.progress / 100 : info.progress;
    onStatus({
      phase: 'downloading',
      progress: fraction,
      heard: '',
      message: `Downloading the French model… ${Math.round(fraction * 100)}%`,
    });
    return;
  }
  if (info.status === 'initiate' || info.status === 'download') {
    onStatus({ phase: 'downloading', progress: 0, heard: '', message: 'Downloading the French model…' });
  }
}

function readTranscript(result: unknown): string {
  if (!result || typeof result !== 'object') return '';
  if ('text' in result && typeof result.text === 'string') return result.text;
  if (Array.isArray(result)) return result.map((item) => readTranscript(item)).filter(Boolean).join(' ');
  return '';
}

async function hasWebGPU(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try {
    return (await gpu.requestAdapter()) !== null;
  } catch {
    return false;
  }
}
