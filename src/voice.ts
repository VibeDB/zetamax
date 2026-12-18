import type { KaldiRecognizer, Model } from 'vosk-browser';
import { frenchNumberGrammar } from './french-grammar';
import { canonicalTranscript, sealSpeech } from './french';
import { PartialSpeech, SpokenDigits, commitFollow, emptyFollow, followSpeech } from './voice-type';
import type { AnswerTone, SpeechFollow } from './voice-type';

export const VOICE_STORAGE_KEY = 'zetamax.voice';

/** Same-origin copy of vosk-model-small-fr-0.22, fetched into dist/ at build time. */
export const MODEL_PATH = 'models/vosk-model-small-fr-0.22.zip';

const CACHE_NAME = 'zetamax-vosk-v1';

export type VoicePhase = 'idle' | 'downloading' | 'loading' | 'listening' | 'error';

export interface VoiceSnapshot {
  phase: VoicePhase;
  progress: number | null;
  heard: string;
  message: string;
}

type SnapshotListener = (snapshot: VoiceSnapshot) => void;

const idleSnapshot = (): VoiceSnapshot => ({ phase: 'idle', progress: null, heard: '', message: '' });

export function voiceModelUrl(): string {
  return new URL(MODEL_PATH, new URL('.', document.baseURI)).href;
}

export function loadVoiceEnabled(storage: Pick<Storage, 'getItem'>): boolean {
  return storage.getItem(VOICE_STORAGE_KEY) === 'on';
}

export function saveVoiceEnabled(storage: Pick<Storage, 'setItem'>, enabled: boolean): void {
  storage.setItem(VOICE_STORAGE_KEY, enabled ? 'on' : 'off');
}

export class VoiceInput {
  private enabled = false;
  private listening = false;
  private target: number | null = null;
  private follow: SpeechFollow = emptyFollow();
  private heardRaw = '';
  private session = 0;
  private model: Model | null = null;
  private modelTask: Promise<Model> | null = null;
  private downloadAbort: AbortController | null = null;
  private opening = false;
  private grammarEnabled = true;
  private stream: MediaStream | null = null;
  private audio: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private mute: GainNode | null = null;
  private recognizer: KaldiRecognizer | null = null;
  private snapshot: VoiceSnapshot = idleSnapshot();
  private readonly digits: SpokenDigits;
  private readonly gate: PartialSpeech;

  constructor(
    private readonly onChange: SnapshotListener,
    private readonly onPaint: (text: string) => void,
    private readonly onAccept: (value: number) => void,
    private readonly onTone: (tone: AnswerTone) => void = () => undefined,
  ) {
    this.digits = new SpokenDigits(
      (text) => this.onPaint(text),
      (value) => this.commitSpoken(value),
      (fn, ms) => window.setTimeout(fn, ms),
      (id) => window.clearTimeout(id),
      (tone) => this.onTone(tone),
      () => this.target,
    );
    this.gate = new PartialSpeech(
      (value) => this.digits.offer(value),
      (fn, ms) => window.setTimeout(fn, ms),
      (id) => window.clearTimeout(id),
      () => this.digits.abandon(),
    );
  }

  current(): VoiceSnapshot {
    return this.snapshot;
  }

  /**
   * `prefetch` downloads the model. Restoring a saved preference passes false so
   * a page load does not fetch anything until the user turns voice on or starts a drill.
   */
  setEnabled(enabled: boolean, prefetch = true): void {
    this.enabled = enabled;
    if (!enabled) {
      this.halt();
      this.publish(idleSnapshot());
      return;
    }
    if (prefetch && !this.model && !this.modelTask) {
      void this.ensureModel().catch((error: unknown) => {
        if (!this.enabled || isAbort(error)) return;
        this.publish(errorSnapshot(error));
      });
    }
  }

  async start(target: number): Promise<void> {
    if (!this.enabled) return;
    this.dropSpoken();
    this.follow = emptyFollow();
    this.target = target;
    this.heardRaw = '';
    this.listening = true;
    if (this.stream) {
      this.publish(this.listeningSnapshot(''));
      return;
    }
    if (this.opening) return;
    const session = this.session;
    this.opening = true;
    try {
      const model = await this.ensureModel();
      if (!this.stillCurrent(session)) return;
      await this.openMic(model, session);
    } catch (error) {
      if (!this.stillCurrent(session)) return;
      this.releaseMic();
      this.publish(errorSnapshot(error));
    } finally {
      this.opening = false;
    }
  }

  setTarget(target: number): void {
    this.dropSpoken();
    this.follow = { cursor: this.follow.cursor, anchor: '' };
    this.target = target;
    if (this.listening && this.snapshot.phase === 'listening') this.publish(this.listeningSnapshot(''));
  }

  /** The keyboard took the field, so a pending voice answer must not land on top of it. */
  noteTyped(): void {
    this.dropSpoken();
    this.follow = { cursor: sealSpeech(this.follow.cursor, this.heardRaw, performance.now()), anchor: '' };
    this.heardRaw = '';
  }

  stop(): void {
    const wasListening = this.listening || this.opening;
    this.dropSpoken();
    this.listening = false;
    this.target = null;
    this.follow = emptyFollow();
    this.heardRaw = '';
    this.releaseMic();
    if (!this.enabled) {
      this.publish(idleSnapshot());
      return;
    }
    if (wasListening && this.snapshot.phase !== 'downloading' && this.snapshot.phase !== 'loading') {
      this.publish(this.model?.ready ? readySnapshot() : idleSnapshot());
    }
  }

  private halt(): void {
    this.dropSpoken();
    this.listening = false;
    this.session += 1;
    this.target = null;
    this.follow = emptyFollow();
    this.heardRaw = '';
    this.downloadAbort?.abort();
    this.releaseMic();
  }

  private stillCurrent(session: number): boolean {
    return this.listening && this.enabled && session === this.session;
  }

  private async ensureModel(): Promise<Model> {
    if (this.model?.ready) return this.model;
    if (this.modelTask) return this.modelTask;
    const session = this.session;
    const task = this.loadModel(session);
    this.modelTask = task;
    try {
      const model = await task;
      this.model = model;
      if (this.enabled && !this.listening) this.publish(readySnapshot());
      return model;
    } catch (error) {
      if (this.modelTask === task) this.modelTask = null;
      throw error;
    }
  }

  private async loadModel(session: number): Promise<Model> {
    const url = voiceModelUrl();
    const abort = new AbortController();
    this.downloadAbort = abort;
    this.publish({ phase: 'downloading', progress: 0, heard: '', message: 'Downloading the French model…' });
    let source = url;
    try {
      source = await modelBlobUrl(url, abort.signal, (progress) => {
        if (session !== this.session || !this.enabled) return;
        const percent = progress === null ? '' : ` ${Math.round(progress * 100)}%`;
        this.publish({
          phase: 'downloading',
          progress,
          heard: '',
          message: `Downloading the French model…${percent}`,
        });
      });
    } catch (error) {
      if (isAbort(error) || !this.enabled || session !== this.session) throw error;
      // Cache API is unavailable. Vosk fetches the same-origin file itself, once.
      source = url;
    }
    if (!this.enabled || session !== this.session) {
      if (source.startsWith('blob:')) URL.revokeObjectURL(source);
      throw new DOMException('Aborted', 'AbortError');
    }
    this.publish({ phase: 'loading', progress: null, heard: '', message: 'Loading the speech model…' });
    try {
      return await openModel(source);
    } finally {
      if (source.startsWith('blob:')) URL.revokeObjectURL(source);
    }
  }

  private async openMic(model: Model, session: number): Promise<void> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
      video: false,
    });
    if (!this.stillCurrent(session)) {
      stopStream(stream);
      return;
    }
    const audio = new AudioContext();
    await audio.resume();
    if (!this.stillCurrent(session)) {
      stopStream(stream);
      await audio.close();
      return;
    }
    const source = audio.createMediaStreamSource(stream);
    const processor = audio.createScriptProcessor(4096, 1, 1);
    const mute = audio.createGain();
    mute.gain.value = 0;
    this.stream = stream;
    this.audio = audio;
    this.source = source;
    this.processor = processor;
    this.mute = mute;
    this.attachRecognizer(model, audio.sampleRate);
    processor.onaudioprocess = (event) => {
      const recognizer = this.recognizer;
      if (!recognizer) return;
      try {
        recognizer.acceptWaveform(event.inputBuffer);
      } catch {
        // A buffer can arrive while the recognizer is being replaced.
      }
    };
    source.connect(processor);
    processor.connect(mute);
    mute.connect(audio.destination);
    if (!this.stillCurrent(session)) {
      this.releaseMic();
      return;
    }
    this.publish(this.listeningSnapshot(''));
  }

  private attachRecognizer(model: Model, sampleRate: number): void {
    this.recognizer?.remove();
    const grammar = this.grammarEnabled ? frenchNumberGrammar() : undefined;
    const recognizer = new model.KaldiRecognizer(sampleRate, grammar);
    const usingGrammar = this.grammarEnabled;
    recognizer.on('partialresult', (message) => {
      if (message.event !== 'partialresult') return;
      this.onTranscript(message.result.partial, 'partial');
    });
    recognizer.on('result', (message) => {
      if (message.event !== 'result') return;
      this.onTranscript(message.result.text, 'final');
    });
    recognizer.on('error', (message) => {
      if (message.event !== 'error') return;
      if (usingGrammar && /could not be created/i.test(message.error)) {
        this.grammarEnabled = false;
        if (this.audio) this.attachRecognizer(model, this.audio.sampleRate);
        return;
      }
      if (/not ready/i.test(message.error)) return;
      this.releaseMic();
      this.publish(errorSnapshot(new Error(message.error)));
    });
    this.recognizer = recognizer;
  }

  private onTranscript(text: string, phase: 'partial' | 'final'): void {
    if (!this.listening || this.target === null) return;
    // Vosk clears the partial between "quatre" and the final "quatre-vingts".
    // An empty partial is not a new hypothesis and must not drop the hold.
    if (phase === 'partial' && !canonicalTranscript(text)) {
      this.gate.pause();
      return;
    }
    this.heardRaw = text;
    const step = followSpeech(this.follow, text, this.target, phase, performance.now());
    this.follow = step.follow;
    if (step.value !== null) this.gate.submit(step.value, step.follow.anchor, phase);
    else if (step.disarm) this.dropSpoken();
    this.publish(this.listeningSnapshot(canonicalTranscript(text)));
  }

  private dropSpoken(): void {
    this.gate.cancel();
    this.digits.stop();
  }

  private commitSpoken(value: number): void {
    if (!this.listening || this.target !== value) return;
    this.follow = commitFollow(this.follow, this.target, performance.now());
    this.onAccept(value);
  }

  private listeningSnapshot(heard: string): VoiceSnapshot {
    return { phase: 'listening', progress: null, heard, message: 'Listening' };
  }

  private releaseMic(): void {
    this.recognizer?.remove();
    this.recognizer = null;
    if (this.processor) this.processor.onaudioprocess = null;
    this.source?.disconnect();
    this.processor?.disconnect();
    this.mute?.disconnect();
    this.source = null;
    this.processor = null;
    this.mute = null;
    const audio = this.audio;
    this.audio = null;
    if (audio) void audio.close().catch(() => undefined);
    stopStream(this.stream);
    this.stream = null;
  }

  private publish(snapshot: VoiceSnapshot): void {
    this.snapshot = snapshot;
    this.onChange(snapshot);
  }
}

function readySnapshot(): VoiceSnapshot {
  return { phase: 'idle', progress: null, heard: '', message: 'French model ready' };
}

function errorSnapshot(error: unknown): VoiceSnapshot {
  return { phase: 'error', progress: null, heard: '', message: voiceErrorText(error) };
}

function voiceErrorText(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Microphone permission was denied. You can still type.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'NotReadableError') {
    return 'No microphone is available. You can still type.';
  }
  if (isAbort(error)) return '';
  if (error instanceof Error && error.message) return `${error.message} You can still type.`;
  return 'Voice input failed. You can still type.';
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}

/**
 * Vosk's worker fetches the model URL itself. Handing it the page URL downloads
 * the zip a second time, because that fetch does not see the Cache API and a
 * static host may send Cache-Control: no-cache. The zip is stored in the Cache
 * API and passed as a blob URL, so the only network read is this one.
 */
async function modelBlobUrl(
  url: string,
  signal: AbortSignal,
  onProgress: (progress: number | null) => void,
): Promise<string> {
  if (!('caches' in window)) throw new Error('Cache API is unavailable');
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(url);
  if (cached) {
    onProgress(1);
    return URL.createObjectURL(await cached.blob());
  }
  const response = await fetch(url, { signal });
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
  const model = new VoskModel(url, -1);
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      if (error) {
        model.terminate();
        reject(error);
        return;
      }
      resolve(model);
    };
    model.on('load', (message) => {
      if (message.event !== 'load') return;
      if (message.result) finish();
      else finish(new Error('The speech model could not be loaded.'));
    });
    model.on('error', (message) => {
      if (message.event !== 'error') return;
      finish(new Error(message.error || 'The speech model could not be loaded.'));
    });
  });
}
