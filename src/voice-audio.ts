import { NoiseSuppressorWorklet_Name } from '@timephy/rnnoise-wasm';
import type { FrameProcessor } from '@ricky0123/vad-web';
import type { FrameProcessorEvent } from '@ricky0123/vad-web/dist/frame-processor.js';
import { PCM_FRAME_SAMPLES, PCM_RATE, PCM_WORKLET, RNNOISE_WORKLET, SILERO_MODEL, VAD_WASM_DIR, createEnergySegmenter, voiceAsset } from './voice-pcm';

const RNNOISE_RATES = new Set([44100, 48000]);

export interface DenoisedMic {
  context: AudioContext;
  /** High-pass output, or the RNNoise worklet when it started. */
  output: AudioNode;
  rnnoise: boolean;
  stop(): Promise<void>;
}

export interface PcmTap {
  stop(): void;
}

export interface SpeechSegmenter {
  push(samples: Float32Array): void;
  reset(): void;
  stop(): void;
}

const MIC_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  channelCount: 1,
};

export async function openDenoisedMic(): Promise<DenoisedMic> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('No microphone is available.');
  const stream = await requestMic();
  let context: AudioContext | null = null;
  try {
    context = await openContext();
    return await buildMic(stream, context);
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    if (context) await context.close().catch(() => undefined);
    throw error;
  }
}

async function buildMic(stream: MediaStream, context: AudioContext): Promise<DenoisedMic> {
  const source = context.createMediaStreamSource(stream);
  const highpass = context.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = 100;
  highpass.Q.value = 0.7;
  highpass.channelCount = 1;
  highpass.channelCountMode = 'explicit';
  source.connect(highpass);

  let output: AudioNode = highpass;
  let rnnoise = false;
  if (RNNOISE_RATES.has(context.sampleRate)) {
    const suppressed = await startRnnoise(context, highpass);
    if (suppressed) {
      output = suppressed;
      rnnoise = true;
    }
  }

  return {
    context,
    output,
    rnnoise,
    async stop() {
      source.disconnect();
      if (output !== highpass) highpass.disconnect();
      output.disconnect();
      stream.getTracks().forEach((track) => track.stop());
      await context.close().catch(() => undefined);
    },
  };
}

export interface MicTap {
  mic: DenoisedMic;
  tap: PcmTap;
}

/** Open the mic and start PCM frames, tearing both down if `aborted` becomes true. */
export async function startMicTap(
  onFrame: (frame: Float32Array) => void,
  aborted: () => boolean,
): Promise<MicTap | null> {
  const mic = await openDenoisedMic();
  if (aborted()) {
    await mic.stop();
    return null;
  }
  try {
    const tap = await tapPcm(mic, onFrame);
    if (aborted()) {
      tap.stop();
      await mic.stop();
      return null;
    }
    return { mic, tap };
  } catch (error) {
    await mic.stop().catch(() => undefined);
    throw error;
  }
}

/** 16 kHz mono frames from the denoised graph, via an AudioWorklet. */
export async function tapPcm(mic: DenoisedMic, onFrame: (frame: Float32Array) => void): Promise<PcmTap> {
  await mic.context.audioWorklet.addModule(absoluteAsset(PCM_WORKLET));
  const node = new AudioWorkletNode(mic.context, 'pcm-capture', {
    channelCount: 1,
    channelCountMode: 'explicit',
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
    processorOptions: { targetRate: PCM_RATE, frameSamples: PCM_FRAME_SAMPLES },
  });
  node.port.onmessage = (event: MessageEvent<unknown>) => {
    if (event.data instanceof Float32Array) onFrame(event.data);
  };
  const mute = mic.context.createGain();
  mute.gain.value = 0;
  mic.output.connect(node);
  node.connect(mute);
  mute.connect(mic.context.destination);
  return {
    stop() {
      node.port.onmessage = null;
      node.port.close();
      node.disconnect();
      mute.disconnect();
    },
  };
}

/**
 * Silero VAD v5 on 16 kHz frames, single-threaded so GitHub Pages does not need
 * SharedArrayBuffer. An energy gate is used when the ONNX model cannot start.
 */
export async function createSpeechSegmenter(onUtterance: (audio: Float32Array) => void): Promise<SpeechSegmenter> {
  try {
    return await createSileroSegmenter(onUtterance);
  } catch {
    return energySegmenter(onUtterance);
  }
}

async function requestMic(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: MIC_CONSTRAINTS, video: false });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'OverconstrainedError') {
      return navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
    }
    throw error;
  }
}

async function openContext(): Promise<AudioContext> {
  let context: AudioContext;
  try {
    context = new AudioContext({ sampleRate: 48000 });
  } catch {
    context = new AudioContext();
  }
  await context.resume();
  return context;
}

async function startRnnoise(context: AudioContext, source: AudioNode): Promise<AudioWorkletNode | null> {
  try {
    await context.audioWorklet.addModule(absoluteAsset(RNNOISE_WORKLET));
    const node = new AudioWorkletNode(context, NoiseSuppressorWorklet_Name, {
      channelCount: 1,
      channelCountMode: 'explicit',
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    source.connect(node);
    return node;
  } catch {
    return null;
  }
}

async function createSileroSegmenter(onUtterance: (audio: Float32Array) => void): Promise<SpeechSegmenter> {
  const [{ FrameProcessor, Message }, { Silero }, { ort }] = await Promise.all([
    import('@ricky0123/vad-web'),
    import('@ricky0123/vad-web/dist/models/silero.js'),
    import('@ricky0123/vad-web/dist/real-time-vad.js'),
  ]);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = absoluteAsset(VAD_WASM_DIR);
  const response = await fetch(absoluteAsset(SILERO_MODEL));
  if (!response.ok) throw new Error(`Silero VAD could not be loaded (${response.status}).`);
  const bytes = await response.arrayBuffer();
  const model = await Silero.new(ort, () => Promise.resolve(bytes));
  const processor = new FrameProcessor(
    (frame) => model.process(frame),
    () => model.reset_state(),
    {
      positiveSpeechThreshold: 0.5,
      negativeSpeechThreshold: 0.35,
      redemptionMs: 450,
      preSpeechPadMs: 300,
      minSpeechMs: 200,
      submitUserSpeechOnPause: false,
    },
    PCM_FRAME_SAMPLES / 16,
  );
  processor.resume();
  return new FrameSegmenter(processor, (event) => {
    if (event.msg === Message.SpeechEnd) onUtterance(event.audio);
  }, () => {
    void model.release().catch(() => undefined);
  });
}

function energySegmenter(onUtterance: (audio: Float32Array) => void): SpeechSegmenter {
  const energy = createEnergySegmenter();
  return {
    push(samples) {
      for (const utterance of energy.push(samples)) onUtterance(utterance);
    },
    reset() {
      energy.reset();
    },
    stop() {
      energy.reset();
    },
  };
}

class FrameSegmenter implements SpeechSegmenter {
  private pending: Float32Array<ArrayBufferLike> = new Float32Array(0);
  private chain: Promise<void> = Promise.resolve();
  private epoch = 0;
  private stopped = false;

  constructor(
    private readonly processor: FrameProcessor,
    private readonly handle: (event: FrameProcessorEvent) => void,
    private readonly release: () => void,
  ) {}

  push(samples: Float32Array): void {
    this.pending = join(this.pending, samples);
    const frames: Float32Array[] = [];
    while (this.pending.length >= PCM_FRAME_SAMPLES) {
      frames.push(this.pending.slice(0, PCM_FRAME_SAMPLES));
      this.pending = this.pending.slice(PCM_FRAME_SAMPLES);
    }
    const epoch = this.epoch;
    for (const frame of frames) {
      this.chain = this.chain
        .then(() => {
          if (this.stopped || epoch !== this.epoch) return;
          return this.processor.process(frame, (event) => {
            if (epoch === this.epoch) this.handle(event);
          });
        })
        .catch(() => undefined);
    }
  }

  reset(): void {
    this.epoch += 1;
    this.pending = new Float32Array(0);
    this.processor.reset();
  }

  stop(): void {
    this.stopped = true;
    this.epoch += 1;
    this.pending = new Float32Array(0);
    this.processor.reset();
    this.release();
  }
}

function join(left: Float32Array, right: Float32Array): Float32Array {
  if (left.length === 0) return right.slice();
  const out = new Float32Array(left.length + right.length);
  out.set(left, 0);
  out.set(right, left.length);
  return out;
}

function absoluteAsset(path: string): string {
  return new URL(voiceAsset(path), window.location.href).href;
}
