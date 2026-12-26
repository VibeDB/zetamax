import type { KaldiRecognizer, Model } from 'vosk-browser';
import { frenchNumberGrammar } from './french-grammar';
import { openDenoisedMic, tapPcm } from './voice-audio';
import type { DenoisedMic, PcmTap } from './voice-audio';
import { PCM_RATE, voiceAsset } from './voice-pcm';
import { voskEventAccepted } from './voice-gate';
import type { VoiceSession, VoiceSessionHost, VoiceSnapshot } from './voice';

export const MODEL_PATH = 'models/vosk-model-small-fr-0.22.zip';

const CACHE_NAME = 'zetamax-vosk-v1';

const progressListeners = new Set<(snapshot: VoiceSnapshot) => void>();

let model: Model | null = null;
let modelTask: Promise<Model> | null = null;

export function voiceModelUrl(): string {
  return new URL(voiceAsset(MODEL_PATH), window.location.href).href;
}

export async function prepareVosk(onStatus: (snapshot: VoiceSnapshot) => void, signal: AbortSignal): Promise<void> {
  await ensureModel(onStatus, signal);
  if (!signal.aborted) onStatus(readySnapshot());
}

export class VoskSession implements VoiceSession {
  private mic: DenoisedMic | null = null;
  private tap: PcmTap | null = null;
  private recognizer: KaldiRecognizer | null = null;
  private model: Model | null = null;
  private grammarEnabled = true;
  private stopped = false;
  private epoch = 0;

  constructor(
    private readonly host: VoiceSessionHost,
    private readonly signal: AbortSignal,
  ) {}

  async start(): Promise<void> {
    this.stopped = false;
    const loaded = await ensureModel((snapshot) => this.host.onStatus(snapshot), this.signal);
    if (this.stopped || this.signal.aborted) return;
    this.mic = await openDenoisedMic();
    if (this.stopped) {
      await this.mic.stop();
      this.mic = null;
      return;
    }
    this.model = loaded;
    this.attach(loaded);
    this.tap = await tapPcm(this.mic, (frame) => this.accept(frame));
    if (this.stopped) {
      this.stop();
      return;
    }
    this.host.onStatus({ phase: 'listening', progress: null, heard: '', message: 'Listening' });
  }

  reset(): void {
    this.epoch += 1;
    if (this.model && !this.stopped) this.attach(this.model);
  }

  stop(): void {
    this.stopped = true;
    this.epoch += 1;
    this.recognizer?.remove();
    this.recognizer = null;
    this.model = null;
    this.tap?.stop();
    this.tap = null;
    const mic = this.mic;
    this.mic = null;
    if (mic) void mic.stop();
  }

  private attach(loaded: Model): void {
    this.recognizer?.remove();
    const grammar = this.grammarEnabled ? frenchNumberGrammar() : undefined;
    const recognizer = new loaded.KaldiRecognizer(PCM_RATE, grammar);
    this.recognizer = recognizer;
    const usingGrammar = this.grammarEnabled;
    const epoch = this.epoch;
    recognizer.on('partialresult', (message) => {
      if (message.event !== 'partialresult' || !this.current(recognizer, epoch)) return;
      this.host.onTranscript(message.result.partial, 'partial');
    });
    recognizer.on('result', (message) => {
      if (message.event !== 'result' || !this.current(recognizer, epoch)) return;
      this.host.onTranscript(message.result.text, 'final');
    });
    recognizer.on('error', (message) => {
      if (message.event !== 'error' || !this.current(recognizer, epoch)) return;
      if (usingGrammar && /could not be created/i.test(message.error)) {
        this.grammarEnabled = false;
        this.attach(loaded);
        return;
      }
      if (/not ready/i.test(message.error)) return;
      this.host.onStatus({
        phase: 'error',
        progress: null,
        heard: '',
        message: `${message.error} You can still type.`,
      });
      this.stop();
    });
  }

  private current(recognizer: KaldiRecognizer, epoch: number): boolean {
    return this.recognizer === recognizer && voskEventAccepted(epoch, this.epoch, this.stopped);
  }

  private accept(frame: Float32Array): void {
    const recognizer = this.recognizer;
    if (!recognizer) return;
    try {
      recognizer.acceptWaveformFloat(frame.slice(), PCM_RATE);
    } catch {
      // A frame can arrive while the recognizer is being replaced.
    }
  }
}

async function ensureModel(onStatus: (snapshot: VoiceSnapshot) => void, signal: AbortSignal): Promise<Model> {
  progressListeners.add(onStatus);
  try {
    if (model?.ready) {
      if (signal.aborted) throw abortError();
      return model;
    }
    if (!modelTask) {
      modelTask = loadModel().then(
        (loaded) => {
          model = loaded;
          return loaded;
        },
        (error: unknown) => {
          modelTask = null;
          throw error;
        },
      );
      void modelTask.catch(() => undefined);
    }
    return await waitForCaller(modelTask, signal);
  } finally {
    progressListeners.delete(onStatus);
  }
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

async function loadModel(): Promise<Model> {
  const url = voiceModelUrl();
  emit({ phase: 'downloading', progress: 0, heard: '', message: 'Downloading the French model…' });
  let source = url;
  try {
    source = await modelBlobUrl(url, (progress) => {
      const percent = progress === null ? '' : ` ${Math.round(progress * 100)}%`;
      emit({
        phase: 'downloading',
        progress,
        heard: '',
        message: `Downloading the French model…${percent}`,
      });
    });
  } catch {
    source = url;
  }
  emit({ phase: 'loading', progress: null, heard: '', message: 'Loading the speech model…' });
  try {
    return await openModel(source);
  } finally {
    if (source.startsWith('blob:')) URL.revokeObjectURL(source);
  }
}

function emit(snapshot: VoiceSnapshot): void {
  for (const listener of progressListeners) listener(snapshot);
}

function readySnapshot(): VoiceSnapshot {
  return { phase: 'idle', progress: null, heard: '', message: 'French model ready' };
}

/**
 * Vosk's worker fetches the model URL itself. Handing it the page URL downloads
 * the zip a second time, because that fetch does not see the Cache API and a
 * static host may send Cache-Control: no-cache. The zip is stored in the Cache
 * API and passed as a blob URL, so the only network read is this one.
 */
async function modelBlobUrl(url: string, onProgress: (progress: number | null) => void): Promise<string> {
  if (!('caches' in window)) throw new Error('Cache API is unavailable');
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(url);
  if (cached) {
    onProgress(1);
    return URL.createObjectURL(await cached.blob());
  }
  const response = await fetch(url);
  if (!response.ok || !response.body) {
    throw new Error(`The speech model could not be downloaded (${response.status}).`);
  }
  const total = Number(response.headers.get('Content-Length'));
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    chunks.push(value);
    received += value.byteLength;
    onProgress(Number.isFinite(total) && total > 0 ? received / total : null);
  }
  const type = response.headers.get('Content-Type') ?? 'application/zip';
  const buffer = new ArrayBuffer(received);
  const view = new Uint8Array(buffer);
  let offset = 0;
  for (const chunk of chunks) {
    view.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const body = new Blob([buffer], { type });
  const headers = new Headers({ 'Content-Type': type, 'Content-Length': String(body.size) });
  await cache.put(url, new Response(body, { headers, status: 200 }));
  return URL.createObjectURL(body);
}

async function openModel(url: string): Promise<Model> {
  const { Model: VoskModel } = await import('vosk-browser');
  const loaded = new VoskModel(url, -1);
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      if (error) {
        loaded.terminate();
        reject(error);
        return;
      }
      resolve(loaded);
    };
    loaded.on('load', (message) => {
      if (message.event !== 'load') return;
      if (message.result) finish();
      else finish(new Error('The speech model could not be loaded.'));
    });
    loaded.on('error', (message) => {
      if (message.event !== 'error') return;
      finish(new Error(message.error || 'The speech model could not be loaded.'));
    });
  });
}

