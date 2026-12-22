export const VOICE_PREFS_KEY = 'zetamax.voicePrefs.v1';
export const VOICE_KEYS_KEY = 'zetamax.voiceKeys.v1';

export const VOICE_ENGINES = ['whisper', 'deepgram', 'openai', 'vosk'] as const;

export type VoiceEngineId = (typeof VOICE_ENGINES)[number];

export type CloudEngineId = 'deepgram' | 'openai';

export interface VoicePrefs {
  engine: VoiceEngineId;
}

export interface VoiceKeys {
  deepgram: string;
  openai: string;
}

const DEFAULT_PREFS: VoicePrefs = { engine: 'whisper' };

const EMPTY_KEYS: VoiceKeys = { deepgram: '', openai: '' };

export function isVoiceEngine(value: unknown): value is VoiceEngineId {
  return typeof value === 'string' && (VOICE_ENGINES as readonly string[]).includes(value);
}

export function isCloudEngine(engine: VoiceEngineId): engine is CloudEngineId {
  return engine === 'deepgram' || engine === 'openai';
}

export function loadVoicePrefs(storage: Pick<Storage, 'getItem'>): VoicePrefs {
  const raw = storage.getItem(VOICE_PREFS_KEY);
  if (!raw) return { ...DEFAULT_PREFS };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed) || !isVoiceEngine(parsed.engine)) return { ...DEFAULT_PREFS };
    return { engine: parsed.engine };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveVoicePrefs(storage: Pick<Storage, 'setItem'>, prefs: VoicePrefs): void {
  storage.setItem(VOICE_PREFS_KEY, JSON.stringify({ engine: prefs.engine }));
}

export function loadVoiceKeys(storage: Pick<Storage, 'getItem'>): VoiceKeys {
  const raw = storage.getItem(VOICE_KEYS_KEY);
  if (!raw) return { ...EMPTY_KEYS };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) return { ...EMPTY_KEYS };
    return {
      deepgram: typeof parsed.deepgram === 'string' ? parsed.deepgram : '',
      openai: typeof parsed.openai === 'string' ? parsed.openai : '',
    };
  } catch {
    return { ...EMPTY_KEYS };
  }
}

export function saveVoiceKey(
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
  engine: CloudEngineId,
  key: string,
): void {
  const keys = loadVoiceKeys(storage);
  keys[engine] = key.trim();
  if (!keys.deepgram && !keys.openai) {
    storage.removeItem(VOICE_KEYS_KEY);
    return;
  }
  storage.setItem(VOICE_KEYS_KEY, JSON.stringify(keys));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
