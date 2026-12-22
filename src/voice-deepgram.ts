import { tapPcm, openDenoisedMic } from './voice-audio';
import type { DenoisedMic, PcmTap } from './voice-audio';
import { cloudVoiceError, deepgramCloseKind, deepgramListenUrl, deepgramProtocols } from './voice-cloud';
import { createDeepgramGate, pushDeepgramGate, resetDeepgramGate } from './voice-gate';
import type { DeepgramGate } from './voice-gate';
import { floatToInt16 } from './voice-pcm';
import type { VoiceSession, VoiceSessionHost } from './voice';

interface DeepgramMessage {
  type?: string;
  is_final?: boolean;
  speech_final?: boolean;
  channel?: { alternatives?: Array<{ transcript?: string }> };
  description?: string;
  message?: string;
  error?: string;
}

export class DeepgramSession implements VoiceSession {
  private socket: WebSocket | null = null;
  private mic: DenoisedMic | null = null;
  private tap: PcmTap | null = null;
  private gate: DeepgramGate = createDeepgramGate();
  private stopping = false;

  constructor(
    private readonly host: VoiceSessionHost,
    private readonly apiKey: string,
  ) {}

  async start(): Promise<void> {
    if (!this.apiKey) throw new Error(cloudVoiceError('Deepgram', 'missing'));
    this.stopping = false;
    const socket = await openSocket(deepgramListenUrl(), deepgramProtocols(this.apiKey), 'Deepgram');
    if (this.stopping) {
      socket.close();
      return;
    }
    this.socket = socket;
    socket.onmessage = (event) => this.onMessage(event);
    socket.onclose = (event) => {
      if (this.stopping) return;
      const kind = deepgramCloseKind(event.code, event.reason);
      if (kind === 'ok') return;
      this.fail(cloudVoiceError('Deepgram', kind));
    };
    this.mic = await openDenoisedMic();
    if (this.stopping) {
      await this.release();
      return;
    }
    this.tap = await tapPcm(this.mic, (frame) => this.send(frame));
    if (this.stopping) {
      await this.release();
      return;
    }
    this.host.onStatus({ phase: 'listening', progress: null, heard: '', message: 'Listening' });
  }

  reset(): void {
    this.gate = resetDeepgramGate(this.gate);
  }

  stop(): void {
    this.stopping = true;
    this.gate = createDeepgramGate();
    void this.release();
  }

  private send(frame: Float32Array): void {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    const pcm = floatToInt16(frame);
    socket.send(pcm.buffer);
  }

  private onMessage(event: MessageEvent<unknown>): void {
    if (typeof event.data !== 'string') return;
    let message: DeepgramMessage;
    try {
      message = JSON.parse(event.data) as DeepgramMessage;
    } catch {
      return;
    }
    if (message.type === 'Error' || message.error) {
      const detail = message.description || message.message || message.error || 'Deepgram rejected the stream.';
      const kind = /unauthorized|invalid|forbidden|401|403/i.test(detail) ? 'key' : 'other';
      this.fail(cloudVoiceError('Deepgram', kind));
      return;
    }
    if (message.type && message.type !== 'Results') return;
    const transcript = message.channel?.alternatives?.[0]?.transcript ?? '';
    const applied = pushDeepgramGate(this.gate, transcript, message.is_final === true, message.speech_final === true);
    this.gate = applied.gate;
    if (applied.emit) this.host.onTranscript(applied.emit.text, applied.emit.phase);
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
    if (socket && socket.readyState === WebSocket.OPEN) socket.close();
  }
}

function openSocket(url: string, protocols: string[], service: string): Promise<WebSocket> {
  const socket = new WebSocket(url, protocols);
  return new Promise((resolve, reject) => {
    const rejectOnce = (error: Error) => {
      socket.onopen = null;
      socket.onclose = null;
      socket.onerror = null;
      reject(error);
    };
    socket.onopen = () => {
      socket.onopen = null;
      socket.onclose = null;
      socket.onerror = null;
      resolve(socket);
    };
    socket.onerror = () => rejectOnce(new Error(cloudVoiceError(service, 'network')));
    socket.onclose = (event) => {
      const kind = deepgramCloseKind(event.code, event.reason);
      rejectOnce(new Error(cloudVoiceError(service, kind === 'ok' ? 'network' : kind)));
    };
  });
}
