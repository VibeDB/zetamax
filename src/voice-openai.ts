import { tapPcm, openDenoisedMic } from './voice-audio';
import type { DenoisedMic, PcmTap } from './voice-audio';
import { cloudVoiceError, deepgramCloseKind, openaiFailureKind, openaiProtocols, openaiSessionUpdate, OPENAI_REALTIME_URL } from './voice-cloud';
import { floatToInt16, int16ToBase64, resampleLinear, OPENAI_PCM_RATE, PCM_RATE } from './voice-pcm';
import type { VoiceSession, VoiceSessionHost } from './voice';

interface OpenAIEvent {
  type?: string;
  delta?: string;
  transcript?: string;
  item_id?: string;
  error?: { message?: string; code?: string };
}

export class OpenAISession implements VoiceSession {
  private socket: WebSocket | null = null;
  private mic: DenoisedMic | null = null;
  private tap: PcmTap | null = null;
  private itemId = '';
  private live = '';
  private stopping = false;

  constructor(
    private readonly host: VoiceSessionHost,
    private readonly apiKey: string,
  ) {}

  async start(): Promise<void> {
    if (!this.apiKey) throw new Error(cloudVoiceError('OpenAI', 'missing'));
    this.stopping = false;
    const socket = new WebSocket(OPENAI_REALTIME_URL, openaiProtocols(this.apiKey));
    this.socket = socket;
    await waitOpen(socket);
    if (this.stopping) {
      socket.close();
      return;
    }
    socket.send(JSON.stringify(openaiSessionUpdate()));
    socket.onmessage = (event) => this.onMessage(event);
    socket.onclose = (event) => {
      if (this.stopping) return;
      const kind = deepgramCloseKind(event.code, event.reason);
      if (kind === 'ok') return;
      this.fail(cloudVoiceError('OpenAI', kind === 'key' ? 'key' : 'network', event.reason));
    };
    this.mic = await openDenoisedMic();
    if (this.stopping) {
      await this.release();
      return;
    }
    this.tap = await tapPcm(this.mic, (frame) => this.send(frame));
    this.host.onStatus({ phase: 'listening', progress: null, heard: '', message: 'Listening' });
  }

  reset(): void {
    this.itemId = '';
    this.live = '';
  }

  stop(): void {
    this.stopping = true;
    this.reset();
    void this.release();
  }

  private send(frame: Float32Array): void {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    const pcm = floatToInt16(resampleLinear(frame, PCM_RATE, OPENAI_PCM_RATE));
    socket.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: int16ToBase64(pcm) }));
  }

  private onMessage(event: MessageEvent<unknown>): void {
    if (typeof event.data !== 'string') return;
    let message: OpenAIEvent;
    try {
      message = JSON.parse(event.data) as OpenAIEvent;
    } catch {
      return;
    }
    if (message.type === 'error') {
      const detail = message.error?.message || 'OpenAI rejected the stream.';
      const kind = openaiFailureKind(message.error?.code ?? '', detail);
      this.fail(cloudVoiceError('OpenAI', kind, detail));
      return;
    }
    if (message.type === 'conversation.item.input_audio_transcription.delta') {
      if (message.item_id && message.item_id !== this.itemId) {
        this.itemId = message.item_id;
        this.live = '';
      }
      this.live += message.delta ?? '';
      const text = this.live.trim();
      if (text) this.host.onTranscript(text, 'partial');
      return;
    }
    if (message.type === 'conversation.item.input_audio_transcription.completed') {
      const text = (message.transcript || this.live).trim();
      this.itemId = '';
      this.live = '';
      if (text) this.host.onTranscript(text, 'final');
    }
  }

  private fail(message: string): void {
    this.host.onStatus({ phase: 'error', progress: null, heard: '', message });
    this.stop();
  }

  private async release(): Promise<void> {
    this.tap?.stop();
    this.tap = null;
    const mic = this.mic;
    this.mic = null;
    if (mic) await mic.stop().catch(() => undefined);
    const socket = this.socket;
    this.socket = null;
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) socket.close();
  }
}

function waitOpen(socket: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.addEventListener('open', () => resolve(), { once: true });
    socket.addEventListener(
      'error',
      () => reject(new Error(cloudVoiceError('OpenAI', 'network'))),
      { once: true },
    );
    socket.addEventListener(
      'close',
      (event) => {
        const kind = deepgramCloseKind(event.code, event.reason);
        reject(new Error(cloudVoiceError('OpenAI', kind === 'key' ? 'key' : 'network', event.reason)));
      },
      { once: true },
    );
  });
}
