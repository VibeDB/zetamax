import { canonicalTranscript, sealSpeech } from './french';
import { PartialSpeech, SpokenDigits, commitFollow, emptyFollow, followSpeech } from './voice-type';
import type { AnswerTone, SpeechFollow } from './voice-type';
import { loadVoiceKeys } from './voice-prefs';
import type { VoiceEngineId, VoiceKeys } from './voice-prefs';

export const VOICE_STORAGE_KEY = 'zetamax.voice';

export type { VoiceEngineId } from './voice-prefs';

export type VoicePhase = 'idle' | 'downloading' | 'loading' | 'listening' | 'error';

export interface VoiceSnapshot {
  phase: VoicePhase;
  progress: number | null;
  heard: string;
  message: string;
}

export interface VoiceSessionHost {
  onTranscript: (text: string, phase: 'partial' | 'final') => void;
  onStatus: (snapshot: VoiceSnapshot) => void;
}

export interface VoiceSession {
  start(): Promise<void>;
  /** Drop audio and text already in flight so the next question starts clean. */
  reset(): void;
  stop(): void;
}

type SnapshotListener = (snapshot: VoiceSnapshot) => void;

export type SessionOpener = (
  engine: VoiceEngineId,
  host: VoiceSessionHost,
  keys: VoiceKeys,
  signal: AbortSignal,
) => Promise<VoiceSession>;

const idleSnapshot = (): VoiceSnapshot => ({ phase: 'idle', progress: null, heard: '', message: '' });

export function loadVoiceEnabled(storage: Pick<Storage, 'getItem'>): boolean {
  return storage.getItem(VOICE_STORAGE_KEY) === 'on';
}

export function saveVoiceEnabled(storage: Pick<Storage, 'setItem'>, enabled: boolean): void {
  storage.setItem(VOICE_STORAGE_KEY, enabled ? 'on' : 'off');
}

export class VoiceInput {
  private enabled = false;
  private listening = false;
  private engineId: VoiceEngineId = 'whisper';
  private target: number | null = null;
  private follow: SpeechFollow = emptyFollow();
  private heardRaw = '';
  private sessionToken = 0;
  private opening = false;
  private session: VoiceSession | null = null;
  private pendingStart: number | null = null;
  private lifetime = new AbortController();
  private snapshot: VoiceSnapshot = idleSnapshot();
  private readonly digits: SpokenDigits;
  private readonly gate: PartialSpeech;

  constructor(
    private readonly onChange: SnapshotListener,
    private readonly onPaint: (text: string) => void,
    private readonly onAccept: (value: number) => void,
    private readonly onTone: (tone: AnswerTone) => void = () => undefined,
    private readonly readKeys: () => VoiceKeys = () => loadVoiceKeys(localStorage),
    private readonly open: SessionOpener = openSession,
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

  /**
   * `prefetch` downloads a local model. Restoring a saved preference passes false so
   * a page load does not fetch anything until the user turns voice on or starts a drill.
   */
  setEnabled(enabled: boolean, prefetch = true): void {
    this.enabled = enabled;
    if (!enabled) {
      this.halt();
      this.publish(idleSnapshot());
      return;
    }
    if (prefetch) {
      void this.prepare().catch((error: unknown) => {
        if (!this.enabled || isAbort(error)) return;
        this.publish(errorSnapshot(error));
      });
    }
  }

  setEngine(engine: VoiceEngineId): void {
    if (this.engineId === engine) return;
    this.engineId = engine;
    if (!this.enabled || this.listening || this.opening) return;
    this.lifetime.abort();
    this.lifetime = new AbortController();
    void this.prepare().catch((error: unknown) => {
      if (!this.enabled || isAbort(error) || this.engineId !== engine) return;
      this.publish(errorSnapshot(error));
    });
  }

  async start(target: number): Promise<void> {
    if (!this.enabled) return;
    this.dropSpoken();
    this.follow = emptyFollow();
    this.target = target;
    this.heardRaw = '';
    this.listening = true;
    if (this.session && this.snapshot.phase !== 'error') {
      this.session.reset();
      this.publish(this.listeningSnapshot(''));
      return;
    }
    if (this.session) {
      this.session.stop();
      this.session = null;
    }
    if (this.opening) {
      this.pendingStart = target;
      return;
    }
    await this.openCurrent(target);
  }

  private async openCurrent(target: number): Promise<void> {
    const token = this.sessionToken;
    this.opening = true;
    this.target = target;
    try {
      const session = await this.open(this.engineId, this.host(token), this.readKeys(), this.lifetime.signal);
      if (!this.stillCurrent(token)) {
        session.stop();
        return;
      }
      this.session = session;
      await session.start();
      if (!this.stillCurrent(token)) {
        session.stop();
        if (this.session === session) this.session = null;
      }
    } catch (error) {
      if (!this.stillCurrent(token)) return;
      this.session?.stop();
      this.session = null;
      this.publish(errorSnapshot(error));
    } finally {
      if (token === this.sessionToken) {
        this.opening = false;
        const pending = this.pendingStart;
        this.pendingStart = null;
        if (pending !== null && this.listening && this.enabled) await this.start(pending);
      }
    }
  }

  setTarget(target: number): void {
    this.dropSpoken();
    this.follow = { cursor: this.follow.cursor, anchor: '' };
    this.target = target;
    this.heardRaw = '';
    this.session?.reset();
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
    this.opening = false;
    this.pendingStart = null;
    this.sessionToken += 1;
    this.target = null;
    this.follow = emptyFollow();
    this.heardRaw = '';
    this.session?.stop();
    this.session = null;
    if (!this.enabled) {
      this.publish(idleSnapshot());
      return;
    }
    if (this.snapshot.phase === 'error') return;
    if (wasListening && this.snapshot.phase !== 'downloading' && this.snapshot.phase !== 'loading') {
      const local = this.engineId === 'whisper' || this.engineId === 'vosk';
      this.publish(
        local
          ? { phase: 'idle', progress: null, heard: '', message: 'French model ready' }
          : idleSnapshot(),
      );
    }
  }

  private halt(): void {
    this.dropSpoken();
    this.listening = false;
    this.opening = false;
    this.pendingStart = null;
    this.sessionToken += 1;
    this.target = null;
    this.follow = emptyFollow();
    this.heardRaw = '';
    this.lifetime.abort();
    this.lifetime = new AbortController();
    this.session?.stop();
    this.session = null;
  }

  private stillCurrent(token: number): boolean {
    return this.listening && this.enabled && token === this.sessionToken;
  }

  private host(token: number): VoiceSessionHost {
    return {
      onTranscript: (text, phase) => {
        if (!this.stillCurrent(token)) return;
        this.onTranscript(text, phase);
      },
      onStatus: (snapshot) => {
        if (token !== this.sessionToken || !this.enabled) return;
        this.publish(snapshot);
      },
    };
  }

  private async prepare(): Promise<void> {
    const engine = this.engineId;
    const signal = this.lifetime.signal;
    if (engine === 'whisper') {
      const { prepareWhisper } = await import('./voice-whisper');
      if (signal.aborted || !this.enabled || engine !== this.engineId) return;
      await prepareWhisper((snapshot) => this.publishIfIdle(snapshot, engine), signal);
      return;
    }
    if (engine === 'vosk') {
      const { prepareVosk } = await import('./voice-vosk');
      if (signal.aborted || !this.enabled || engine !== this.engineId) return;
      await prepareVosk((snapshot) => this.publishIfIdle(snapshot, engine), signal);
    }
  }

  private publishIfIdle(snapshot: VoiceSnapshot, engine: VoiceEngineId): void {
    if (!this.enabled || this.listening || this.opening || engine !== this.engineId) return;
    this.publish(snapshot);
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

  private publish(snapshot: VoiceSnapshot): void {
    this.snapshot = snapshot;
    this.onChange(snapshot);
  }
}

async function openSession(
  engine: VoiceEngineId,
  host: VoiceSessionHost,
  keys: VoiceKeys,
  signal: AbortSignal,
): Promise<VoiceSession> {
  if (engine === 'whisper') {
    const { WhisperSession } = await import('./voice-whisper');
    return new WhisperSession(host, signal);
  }
  if (engine === 'deepgram') {
    const { DeepgramSession } = await import('./voice-deepgram');
    return new DeepgramSession(host, keys.deepgram);
  }
  if (engine === 'openai') {
    const { OpenAISession } = await import('./voice-openai');
    return new OpenAISession(host, keys.openai);
  }
  const { VoskSession } = await import('./voice-vosk');
  return new VoskSession(host, signal);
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
  if (error instanceof Error && error.message) {
    return error.message.includes('You can still type') ? error.message : `${error.message} You can still type.`;
  }
  return 'Voice input failed. You can still type.';
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}
