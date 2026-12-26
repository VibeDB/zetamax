import { startMicTap } from './voice-audio';
import type { DenoisedMic, PcmTap } from './voice-audio';
import { cloudVoiceError, deepgramCloseKind, openaiFailureKind, openaiProtocols, openaiSessionUpdate, OPENAI_REALTIME_URL } from './voice-cloud';
import { createOpenAIGate, openaiSpeechStarted, pushOpenAIGate, resetOpenAIGate } from './voice-gate';
import type { OpenAIGate } from './voice-gate';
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
  private gate: OpenAIGate = createOpenAIGate();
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
      this.fail(cloudVoiceError('OpenAI', kind === 'key' ? 'key' : 'network'));
    };
    const captured = await startMicTap((frame) => this.send(frame), () => this.stopping);
    if (!captured) {
      await this.release();
      return;
    }
    this.mic = captured.mic;
    this.tap = captured.tap;
    this.host.onStatus({ phase: 'listening', progress: null, heard: '', message: 'Listening' });
  }

  reset(): void {
    this.gate = resetOpenAIGate(this.gate);
    const socket = this.socket;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'input_audio_buffer.clear' }));
    }
  }

  stop(): void {
    this.stopping = true;
    this.gate = createOpenAIGate();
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
      this.fail(cloudVoiceError('OpenAI', kind));
      return;
    }
    if (message.type === 'input_audio_buffer.speech_started') {
      this.gate = openaiSpeechStarted(this.gate);
      return;
    }
    if (message.type === 'conversation.item.input_audio_transcription.delta') {
      const applied = pushOpenAIGate(this.gate, 'delta', message.item_id ?? '', message.delta ?? '');
      this.gate = applied.gate;
      if (applied.emit) this.host.onTranscript(applied.emit.text, applied.emit.phase);
      return;
    }
    if (message.type === 'conversation.item.input_audio_transcription.completed') {
      const applied = pushOpenAIGate(this.gate, 'completed', message.item_id ?? '', message.transcript ?? '');
      this.gate = applied.gate;
      if (applied.emit) this.host.onTranscript(applied.emit.text, applied.emit.phase);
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
    const cleanup = () => {
      socket.removeEventListener('open', onOpen);
      socket.removeEventListener('error', onError);
      socket.removeEventListener('close', onClose);
    };
    const onOpen = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error(cloudVoiceError('OpenAI', 'network')));
    };
    const onClose = (event: Event) => {
      cleanup();
      const kind = deepgramCloseKind((event as CloseEvent).code, (event as CloseEvent).reason);
      reject(new Error(cloudVoiceError('OpenAI', kind === 'key' ? 'key' : 'network')));
    };
    socket.addEventListener('open', onOpen);
    socket.addEventListener('error', onError);
    socket.addEventListener('close', onClose);
  });
}
