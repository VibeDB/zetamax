export const DEEPGRAM_LISTEN_URL = 'wss://api.deepgram.com/v1/listen';

/** French number words boosted on Nova-3. Compounds of these words are already in the lexicon. */
export const FRENCH_NUMBER_KEYTERMS = [
  'zéro',
  'un',
  'deux',
  'trois',
  'quatre',
  'cinq',
  'six',
  'sept',
  'huit',
  'neuf',
  'dix',
  'onze',
  'douze',
  'treize',
  'quatorze',
  'quinze',
  'seize',
  'vingt',
  'trente',
  'quarante',
  'cinquante',
  'soixante',
  'soixante-dix',
  'quatre-vingts',
  'quatre-vingt-dix',
  'cent',
  'mille',
  'moins',
] as const;

export const OPENAI_REALTIME_URL = 'wss://api.openai.com/v1/realtime?intent=transcription';

export const OPENAI_FRENCH_PROMPT =
  'Transcription de nombres en français pour un exercice de calcul mental. Exemples : zéro, quinze, quarante-deux, soixante-dix, quatre-vingts, quatre-vingt-quatorze, trois cent quatre-vingt-dix-neuf, moins quinze.';

export function deepgramProtocols(apiKey: string): string[] {
  return ['token', apiKey];
}

export function deepgramListenUrl(): string {
  const params = new URLSearchParams({
    model: 'nova-3',
    language: 'fr',
    smart_format: 'true',
    interim_results: 'true',
    encoding: 'linear16',
    sample_rate: '16000',
    channels: '1',
    endpointing: '300',
  });
  for (const term of FRENCH_NUMBER_KEYTERMS) params.append('keyterm', term);
  return `${DEEPGRAM_LISTEN_URL}?${params.toString()}`;
}

export interface DeepgramUtterance {
  parts: string[];
}

export function emptyDeepgramUtterance(): DeepgramUtterance {
  return { parts: [] };
}

export interface CloudTranscript {
  text: string;
  phase: 'partial' | 'final';
}

/**
 * Nova-3 finalizes segments before the speaker has finished.
 * Join `is_final` pieces until `speech_final`, and let interim text replace only the open piece.
 */
export function applyDeepgramTranscript(
  state: DeepgramUtterance,
  transcript: string,
  isFinal: boolean,
  speechFinal: boolean,
): { state: DeepgramUtterance; emit: CloudTranscript | null } {
  const clean = transcript.trim();
  if (isFinal) {
    const parts = clean ? [...state.parts, clean] : [...state.parts];
    const text = parts.join(' ').trim();
    if (speechFinal) {
      return { state: emptyDeepgramUtterance(), emit: text ? { text, phase: 'final' } : null };
    }
    return { state: { parts }, emit: text ? { text, phase: 'partial' } : null };
  }
  const text = [...state.parts, clean].filter(Boolean).join(' ').trim();
  return { state, emit: text ? { text, phase: 'partial' } : null };
}

export function deepgramCloseKind(code: number, reason: string): 'ok' | 'key' | 'network' {
  if (code === 1000 || code === 1001) return 'ok';
  if (code === 1008 || code === 4001 || code === 4003 || /unauthorized|invalid|forbidden|401|403/i.test(reason)) {
    return 'key';
  }
  return 'network';
}

/**
 * Browser WebSocket cannot set Authorization. The key travels on the subprotocol.
 * `session.update` is the current transcription session. `pcm16` is 16-bit mono at 24 kHz,
 * sent as `audio/pcm`. gpt-4o-transcribe is the model that still accepts a French `language`
 * hint and server VAD; gpt-live-transcribe does not.
 */
export function openaiProtocols(apiKey: string): string[] {
  return ['realtime', `openai-insecure-api-key.${apiKey}`];
}

export function openaiSessionUpdate(): {
  type: 'session.update';
  session: {
    type: 'transcription';
    audio: {
      input: {
        format: { type: 'audio/pcm'; rate: 24000 };
        transcription: { model: 'gpt-4o-transcribe'; language: 'fr'; prompt: string };
        turn_detection: { type: 'server_vad'; silence_duration_ms: 350 };
      };
    };
  };
} {
  return {
    type: 'session.update',
    session: {
      type: 'transcription',
      audio: {
        input: {
          format: { type: 'audio/pcm', rate: 24000 },
          transcription: {
            model: 'gpt-4o-transcribe',
            language: 'fr',
            prompt: OPENAI_FRENCH_PROMPT,
          },
          turn_detection: { type: 'server_vad', silence_duration_ms: 350 },
        },
      },
    },
  };
}

export function openaiFailureKind(code: string, message: string): 'key' | 'network' | 'other' {
  if (code === 'invalid_api_key' || /incorrect api key|invalid api key|unauthorized|401|403/i.test(message)) {
    return 'key';
  }
  if (/network|socket|timed out|timeout|connection/i.test(message)) return 'network';
  return 'other';
}

export function cloudVoiceError(service: string, kind: 'missing' | 'key' | 'network' | 'other', detail = ''): string {
  if (kind === 'missing') return `Add a ${service} API key in Settings. You can still type.`;
  if (kind === 'key') return `The ${service} API key was rejected. Check it in Settings. You can still type.`;
  if (kind === 'network') return `The ${service} connection dropped. You can still type.`;
  const text = detail.trim();
  if (!text) return 'Voice input failed. You can still type.';
  return text.includes('You can still type') ? text : `${text} You can still type.`;
}
