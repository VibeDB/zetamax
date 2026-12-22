import { applyDeepgramTranscript, emptyDeepgramUtterance } from './voice-cloud';
import type { CloudTranscript, DeepgramUtterance } from './voice-cloud';

export interface DeepgramGate {
  open: boolean;
  dropUntilClose: boolean;
  utterance: DeepgramUtterance;
}

export function createDeepgramGate(): DeepgramGate {
  return { open: false, dropUntilClose: false, utterance: emptyDeepgramUtterance() };
}

/** A question change drops the open utterance, including a final that arrives late. */
export function resetDeepgramGate(gate: DeepgramGate): DeepgramGate {
  return { open: false, dropUntilClose: gate.open, utterance: emptyDeepgramUtterance() };
}

export function pushDeepgramGate(
  gate: DeepgramGate,
  transcript: string,
  isFinal: boolean,
  speechFinal: boolean,
): { gate: DeepgramGate; emit: CloudTranscript | null } {
  if (gate.dropUntilClose) {
    if (!speechFinal) return { gate, emit: null };
    return { gate: { open: false, dropUntilClose: false, utterance: emptyDeepgramUtterance() }, emit: null };
  }
  const applied = applyDeepgramTranscript(gate.utterance, transcript, isFinal, speechFinal);
  const open = speechFinal ? false : gate.open || transcript.trim() !== '' || applied.emit !== null;
  return { gate: { open, dropUntilClose: false, utterance: applied.state }, emit: applied.emit };
}

export interface OpenAIGate {
  stale: string[];
  seen: string[];
  dropUntilFresh: boolean;
  itemId: string;
  live: string;
}

export function createOpenAIGate(): OpenAIGate {
  return { stale: [], seen: [], dropUntilFresh: false, itemId: '', live: '' };
}

export function resetOpenAIGate(gate: OpenAIGate): OpenAIGate {
  const stale = [...new Set([...gate.stale, ...gate.seen, gate.itemId].filter(Boolean))];
  return { stale, seen: [], dropUntilFresh: true, itemId: '', live: '' };
}

export function openaiSpeechStarted(gate: OpenAIGate): OpenAIGate {
  return { ...gate, dropUntilFresh: false };
}

export function pushOpenAIGate(
  gate: OpenAIGate,
  kind: 'delta' | 'completed',
  itemId: string,
  text: string,
): { gate: OpenAIGate; emit: CloudTranscript | null } {
  if (itemId && gate.stale.includes(itemId)) return { gate, emit: null };
  if (gate.dropUntilFresh) {
    if (!itemId || gate.stale.includes(itemId)) return { gate, emit: null };
  }
  const seen = itemId && !gate.seen.includes(itemId) ? [...gate.seen, itemId] : gate.seen;
  const fresh = { ...gate, seen, dropUntilFresh: false };
  if (kind === 'delta') {
    const live = itemId && itemId !== fresh.itemId ? text : `${fresh.itemId === itemId || !itemId ? fresh.live : ''}${text}`;
    const item = itemId || fresh.itemId;
    const heard = live.trim();
    return { gate: { ...fresh, itemId: item, live }, emit: heard ? { text: heard, phase: 'partial' } : null };
  }
  const heard = (text || fresh.live).trim();
  return { gate: { ...fresh, itemId: '', live: '' }, emit: heard ? { text: heard, phase: 'final' } : null };
}

export function voskEventAccepted(eventEpoch: number, currentEpoch: number, stopped: boolean): boolean {
  return !stopped && eventEpoch === currentEpoch;
}
