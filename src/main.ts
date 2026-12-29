import { createAnswerField, editsAnswer, readTyped, shouldRefocusAnswer } from './answer-field';
import { escapeAction } from './duration';
import { createDrillSession } from './drill-session';
import type { DrillSession, Live } from './drill-session';
import { formatClock, formatDuration, formatSeconds } from './format';
import { loadHistory } from './history';
import { createHistoryView } from './history-view';
import { isConfirmKey } from './keyboard-confirm';
import { drillRecap, formatTwoMinuteAverage } from './recap';
import { countInHistoryEnabled, loadSettings, saveSettings, settingsError } from './settings';
import { createSettingsForm } from './settings-form';
import type { SessionRecord } from './types';
import { coarsePointer, visualViewportBox } from './touch-play';
import { isCloudEngine, loadVoiceKeys, loadVoicePrefs, saveVoiceKey, saveVoicePrefs } from './voice-prefs';
import type { VoiceEngineId } from './voice-prefs';
import { VoiceInput, loadVoiceEnabled, saveVoiceEnabled } from './voice';
import type { VoiceSnapshot } from './voice';
import { answerTone } from './voice-type';

type ScreenName = 'settings' | 'play' | 'end' | 'history';

const SCREEN_NAMES: ScreenName[] = ['settings', 'play', 'end', 'history'];

const screens: Record<ScreenName, HTMLElement> = {
  settings: must('screen-settings', HTMLElement),
  play: must('screen-play', HTMLElement),
  end: must('screen-end', HTMLElement),
  history: must('screen-history', HTMLElement),
};

const form = must('settings-form', HTMLFormElement);
const presetSelect = must('preset', HTMLSelectElement);
const durationInput = must('duration', HTMLSelectElement);
const adaptiveInput = must('adaptive-enabled', HTMLInputElement);
const countInHistoryInput = must('count-in-history', HTMLInputElement);
const opCountInput = must('op-count', HTMLInputElement);
const operandMinInput = must('operand-min', HTMLInputElement);
const operandMaxInput = must('operand-max', HTMLInputElement);
const standardFields = must('standard-fields', HTMLElement);
const chainFields = must('chain-fields', HTMLElement);
const formError = must('form-error', HTMLElement);
const voiceInput = must('voice-enabled', HTMLInputElement);
const voiceNote = must('voice-note', HTMLElement);
const voiceOptions = must('voice-options', HTMLElement);
const voiceEngine = must('voice-engine', HTMLSelectElement);
const voiceKeyField = must('voice-key-field', HTMLElement);
const voiceKey = must('voice-key', HTMLInputElement);
const voiceSetupStatus = must('voice-setup-status', HTMLElement);
const startButton = must('start', HTMLButtonElement);
const openHistoryButton = must('open-history', HTMLButtonElement);
const playBand = must('play-band', HTMLElement);
const equation = must('equation', HTMLElement);
const problemEl = must('problem', HTMLElement);
const answerInput = must('answer', HTMLInputElement);
const answerCaret = must('answer-caret', HTMLElement);
const answerSlot = slotOf(answerInput);
const voiceLive = must('voice-live', HTMLElement);
const voiceLiveText = must('voice-live-text', HTMLElement);
const voiceLiveOff = must('voice-live-off', HTMLButtonElement);
const scoreEl = must('score', HTMLElement);
const timerEl = must('timer', HTMLElement);
const touchControls = must('touch-controls', HTMLElement);
const touchStopButton = must('touch-stop', HTMLButtonElement);
const touchConfirmButton = must('touch-confirm', HTMLButtonElement);
const touchRestartButton = must('touch-restart', HTMLButtonElement);
const endScore = must('end-score', HTMLElement);
const endDetail = must('end-detail', HTMLElement);
const endPace = must('end-pace', HTMLElement);
const endHistoryNote = must('end-history-note', HTMLElement);
const endOps = must('end-ops', HTMLElement);
const endSlow = must('end-slow', HTMLElement);
const againButton = must('again', HTMLButtonElement);
const endSettingsButton = must('end-settings', HTMLButtonElement);
const endHistoryButton = must('end-history', HTMLButtonElement);
const historyBackButton = must('history-back', HTMLButtonElement);
const exportButton = must('export-history', HTMLButtonElement);
const importButton = must('import-history', HTMLButtonElement);
const importFile = must('import-file', HTMLInputElement);
const historyMessage = must('history-message', HTMLElement);
const scoreChart = must('score-chart', HTMLElement);
const barChart = must('bar-chart', HTMLElement);
const rankOperation = must('rank-operation', HTMLSelectElement);
const rankOrder = must('rank-order', HTMLSelectElement);
const problemRank = must('problem-rank', HTMLElement);
const rankMoreButton = must('rank-more', HTMLButtonElement);
const sessionList = must('session-list', HTMLElement);

const store = { sessions: loadHistory(localStorage) };
const settingsForm = createSettingsForm(
  {
    presetSelect,
    durationInput,
    adaptiveInput,
    countInHistoryInput,
    opCountInput,
    operandMinInput,
    operandMaxInput,
    standardFields,
    chainFields,
    formError,
    voiceInput,
    voiceEngine,
    voiceKey,
  },
  localStorage,
  loadSettings(localStorage),
);
const answerField = createAnswerField({
  input: answerInput,
  caret: answerCaret,
  slot: answerSlot,
  playBand,
  equation,
});
const historyView = createHistoryView(
  {
    scoreChart,
    barChart,
    rankOperation,
    rankOrder,
    problemRank,
    rankMoreButton,
    sessionList,
    historyMessage,
    importFile,
  },
  store,
  localStorage,
);

let screen: ScreenName = 'settings';
let voiceEnabled = loadVoiceEnabled(localStorage);
let voicePrefs = loadVoicePrefs(localStorage);
let voiceView: VoiceSnapshot = { phase: 'idle', progress: null, heard: '', message: '' };
let drill: DrillSession;

const voice = new VoiceInput(
  (snapshot) => {
    voiceView = snapshot;
    renderVoice();
  },
  paintSpoken,
  (value) => drill.accept(value),
  (tone) => answerField.setTone(tone),
);

drill = createDrillSession({
  store,
  storage: localStorage,
  voice,
  ui: {
    showPlay: () => show('play'),
    showSettings: () => show('settings'),
    showEnd: () => show('end'),
    renderLive,
    renderTimer,
    renderEnd,
    setScore: (score) => {
      scoreEl.textContent = String(score);
    },
    setFormError: (message) => settingsForm.setError(message),
  },
});

settingsForm.buildPresetOptions();
form.addEventListener('submit', (event) => {
  event.preventDefault();
  submitSettings();
});
form.addEventListener('input', (event) => settingsForm.onFormEdit(event));
form.addEventListener('change', (event) => settingsForm.onFormEdit(event));
openHistoryButton.addEventListener('click', () => show('history'));
againButton.addEventListener('click', () => restart());
endSettingsButton.addEventListener('click', () => show('settings'));
endHistoryButton.addEventListener('click', () => show('history'));
historyBackButton.addEventListener('click', () => show('settings'));
exportButton.addEventListener('click', () => historyView.exportSessions());
importButton.addEventListener('click', () => importFile.click());
importFile.addEventListener('change', () => historyView.importSessions());
rankOperation.addEventListener('change', () => {
  historyView.resetRankPage();
  historyView.renderRank();
});
rankOrder.addEventListener('change', () => {
  historyView.resetRankPage();
  historyView.renderRank();
});
rankMoreButton.addEventListener('click', () => historyView.showMoreRank());
for (const input of document.querySelectorAll<HTMLInputElement>('input[type="number"]')) {
  input.inputMode = 'numeric';
}
touchControls.addEventListener('pointerdown', (event) => {
  if (event.target instanceof Element && event.target.closest('button')) event.preventDefault();
});
touchStopButton.addEventListener('click', () => {
  if (screen === 'play') drill.finish('escape');
});
touchConfirmButton.addEventListener('click', () => {
  if (screen !== 'play' || !drill.current()) return;
  voice.noteTyped();
  confirmTypedAnswer();
  answerInput.focus();
});
touchRestartButton.addEventListener('click', () => {
  if (screen === 'play' || screen === 'end') restart();
});
window.matchMedia('(pointer: coarse)').addEventListener('change', () => {
  syncTouchControls();
});
window.visualViewport?.addEventListener('resize', syncPlayViewport);
window.visualViewport?.addEventListener('scroll', syncPlayViewport);
window.addEventListener('resize', syncPlayViewport);
voiceInput.checked = voiceEnabled;
voiceEngine.value = voicePrefs.engine;
voice.setEngine(voicePrefs.engine);
voice.setEnabled(voiceEnabled, false);
fillVoiceKey();
renderVoiceOptions();
voiceInput.addEventListener('change', () => {
  voiceEnabled = voiceInput.checked;
  saveVoiceEnabled(localStorage, voiceEnabled);
  voice.setEnabled(voiceEnabled);
  renderVoiceOptions();
  renderVoice();
});
voiceEngine.addEventListener('change', () => {
  const engine = readVoiceEngine(voiceEngine.value);
  voiceEngine.value = engine;
  voicePrefs = { engine };
  saveVoicePrefs(localStorage, voicePrefs);
  fillVoiceKey();
  renderVoiceOptions();
  voice.setEngine(engine);
  renderVoice();
});
voiceKey.addEventListener('input', () => {
  const engine = readVoiceEngine(voiceEngine.value);
  if (!isCloudEngine(engine)) return;
  saveVoiceKey(localStorage, engine, voiceKey.value);
});
window.addEventListener('pagehide', () => {
  drill.archiveOnHide();
  voice.stop();
});
voiceLiveOff.addEventListener('click', () => {
  voiceEnabled = false;
  voiceInput.checked = false;
  saveVoiceEnabled(localStorage, false);
  voice.setEnabled(false);
  renderVoiceOptions();
  if (screen === 'play') answerInput.focus();
});
answerInput.addEventListener('input', onAnswer);
answerInput.addEventListener('beforeinput', (event) => {
  if (!(event instanceof InputEvent) || screen !== 'play' || !drill.current()) return;
  if (event.inputType === 'insertLineBreak' && coarsePointer()) {
    event.preventDefault();
    voice.noteTyped();
    confirmTypedAnswer();
  }
});
answerInput.addEventListener('keyup', () => answerField.placeCaret());
answerInput.addEventListener('click', () => answerField.placeCaret());
answerInput.addEventListener('blur', (event) => {
  if (screen !== 'play' || !shouldRefocusAnswer(event.relatedTarget)) return;
  requestAnimationFrame(() => {
    if (screen === 'play') answerInput.focus();
  });
});
document.addEventListener('selectionchange', () => {
  if (screen === 'play' && document.activeElement === answerInput) answerField.placeCaret();
});
window.addEventListener('resize', () => {
  if (screen === 'play') answerField.fitEquation();
});
document.addEventListener('keydown', onKeyDown, true);
document.addEventListener('visibilitychange', markDistractedQuestion);
window.addEventListener('blur', markDistractedQuestion);

show('settings');

function onKeyDown(event: KeyboardEvent): void {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (screen === 'play' && editsAnswer(event.key)) voice.noteTyped();

  if (screen === 'play' && drill.current() && isConfirmKey(event.code, event.key, coarsePointer())) {
    event.preventDefault();
    voice.noteTyped();
    confirmTypedAnswer();
    return;
  }

  if (screen === 'play' && answerField.rejected() && answerField.applyRejectedKey(event, onAnswer)) return;

  if (event.key === 'Escape') {
    event.preventDefault();
    const action = escapeAction(screen, event.repeat);
    if (action === 'finish') drill.finish('escape');
    else if (action === 'leave') show('settings');
    return;
  }

  if (event.key === 'h' || event.key === 'H') {
    if (screen === 'settings' || screen === 'end') {
      event.preventDefault();
      show('history');
    }
    return;
  }

  if ((event.key === 'r' || event.key === 'R') && !event.repeat) {
    if (screen === 'play' || screen === 'end') {
      event.preventDefault();
      restart();
    }
    return;
  }

  if (event.key === 'Enter' && !event.repeat && screen === 'settings') {
    const target = event.target;
    if (target instanceof HTMLButtonElement && target !== startButton) return;
    event.preventDefault();
    submitSettings();
    return;
  }

  if (event.key === 'Enter' && !event.repeat && screen === 'end') {
    if (event.target instanceof HTMLButtonElement && event.target !== againButton) return;
    event.preventDefault();
    restart();
  }
}

function submitSettings(): void {
  const settings = settingsForm.readForm();
  settingsForm.setSettings(settings);
  const error = settingsError(settings);
  if (error) {
    settingsForm.setError(error);
    return;
  }
  saveSettings(localStorage, settings);
  try {
    drill.begin(settings);
  } catch {
    settingsForm.setError('These settings cannot make a fair problem. Widen the ranges or enable another operation.');
    show('settings');
  }
}

function restart(): void {
  drill.restart(settingsForm.settings(), screen === 'play');
}

function onAnswer(): void {
  const live = drill.current();
  if (answerField.voicing() || !live) return;
  voice.noteTyped();
  if (answerField.rejected()) {
    answerField.applyRejectedInput(onAnswer);
    return;
  }
  const clean = answerField.sanitizeValue();
  answerField.placeCaret();
  answerField.fitEquation();
  const typed = readTyped(clean);
  answerField.setTone(answerTone('keyboard', typed === null ? 'typing' : 'ready', typed ?? 0, live.current.answer));
  if (typed === null || typed !== live.current.answer) return;
  drill.accept(live.current.answer);
}

function confirmTypedAnswer(): void {
  if (!drill.current()) return;
  answerField.confirmTyped();
}

function paintSpoken(text: string): void {
  if (!drill.current() || screen !== 'play') return;
  answerField.paintSpoken(text);
}

function renderLive(live: Live): void {
  problemEl.textContent = live.current.prompt;
  answerField.clear();
  scoreEl.textContent = String(live.questions.length);
  renderTimer(live);
  answerField.fitEquation();
  answerInput.focus();
}

function renderTimer(live: Live): void {
  const elapsed = performance.now() - live.startedAt;
  timerEl.textContent =
    live.settings.durationSec === null ? formatClock(elapsed) : formatClock(live.endsAt - performance.now());
}

function renderEnd(session: SessionRecord): void {
  const recap = drillRecap(session.questions);
  endScore.textContent = String(recap.score);
  endOps.replaceChildren();
  endSlow.replaceChildren();
  const pace = formatTwoMinuteAverage(session.score, session.elapsedMs);
  endPace.hidden = pace === null;
  endPace.textContent = pace ?? '';
  endHistoryNote.hidden = countInHistoryEnabled(session.settings);
  if (recap.score === 0) {
    endDetail.textContent = emptyDetail(session);
    return;
  }
  endDetail.textContent = `${timingDetail(session)} · ${formatSeconds(recap.averageMs)} average`;
  for (const operation of recap.operations) {
    const item = document.createElement('span');
    item.textContent = `${operation.mark} ${operation.count} · ${formatSeconds(operation.avgMs)}`;
    endOps.append(item);
  }
  const heading = document.createElement('p');
  heading.className = 'kicker';
  heading.textContent = 'Slowest';
  const list = document.createElement('ol');
  for (const item of recap.slowest) {
    const row = document.createElement('li');
    const problem = document.createElement('span');
    problem.textContent = item.problem;
    const answer = document.createElement('span');
    answer.textContent = String(item.answer);
    const time = document.createElement('span');
    time.className = 'q-time';
    time.textContent = formatSeconds(item.timeMs);
    row.append(problem, answer, time);
    list.append(row);
  }
  endSlow.append(heading, list);
}

function emptyDetail(session: SessionRecord): string {
  if (session.durationSec === null) return `None answered in ${formatClock(session.elapsedMs)}.`;
  if (!session.completed) return 'Stopped early.';
  return `None answered in ${formatDuration(session.durationSec)}.`;
}

function timingDetail(session: SessionRecord): string {
  if (session.durationSec === null) return `in ${formatClock(session.elapsedMs)}`;
  if (!session.completed) {
    return `stopped at ${formatClock(session.elapsedMs)} of ${formatDuration(session.durationSec)}`;
  }
  return `in ${formatDuration(session.durationSec)}`;
}

function show(next: ScreenName): void {
  screen = next;
  for (const name of SCREEN_NAMES) {
    screens[name].hidden = name !== next;
  }
  if (next === 'settings') {
    settingsForm.fillForm(settingsForm.settings());
    renderVoiceOptions();
    startButton.focus();
  } else if (next === 'play') {
    answerInput.focus();
  } else if (next === 'end') {
    againButton.focus();
  } else {
    historyView.open();
    historyBackButton.focus();
  }
  renderVoice();
  syncVoice();
  syncTouchControls();
}

function syncTouchControls(): void {
  touchControls.hidden = screen !== 'play' || !coarsePointer();
  if (screen === 'play') syncPlayViewport();
}

function syncPlayViewport(): void {
  const box = visualViewportBox(window.visualViewport, window.innerHeight);
  document.documentElement.style.setProperty('--play-vv-top', `${box.top}px`);
  document.documentElement.style.setProperty('--play-vv-height', `${box.height}px`);
}

function renderVoiceOptions(): void {
  const engine = readVoiceEngine(voiceEngine.value);
  const cloud = isCloudEngine(engine);
  voiceOptions.hidden = !voiceEnabled;
  voiceKeyField.hidden = !voiceEnabled || !cloud;
  voiceNote.textContent = cloud
    ? 'Audio is sent to the selected service. The key stays in this browser and is never exported. The microphone stays off until a drill starts.'
    : 'Optional. Speech stays on this device. The microphone stays off until a drill starts.';
}

function fillVoiceKey(): void {
  const engine = readVoiceEngine(voiceEngine.value);
  voiceKey.value = isCloudEngine(engine) ? loadVoiceKeys(localStorage)[engine] : '';
}

function readVoiceEngine(value: string): VoiceEngineId {
  if (value === 'deepgram' || value === 'openai' || value === 'vosk' || value === 'whisper') return value;
  return 'whisper';
}

function renderVoice(): void {
  voiceSetupStatus.textContent = screen === 'settings' && voiceEnabled ? voiceView.message : '';
  const showLive = screen === 'play' && voiceEnabled && voiceView.phase !== 'idle';
  voiceLive.hidden = !showLive;
  if (!showLive) return;
  const heard = voiceView.heard ? ` · ${voiceView.heard}` : '';
  voiceLiveText.textContent = `${voiceView.message}${heard}`;
  voiceLiveText.classList.toggle('voice-error', voiceView.phase === 'error');
  voiceLiveOff.hidden = voiceView.phase === 'error' && voiceView.message === '';
}

function syncVoice(): void {
  const live = drill.current();
  if (screen === 'play' && live && voiceEnabled) {
    void voice.start(live.current.answer);
    return;
  }
  voice.stop();
}

function markDistractedQuestion(): void {
  if (screen !== 'play') return;
  drill.markDistracted();
}

function must<T extends HTMLElement>(id: string, ctor: new () => T): T {
  const node = document.getElementById(id);
  if (!(node instanceof ctor)) throw new Error(`Missing #${id}`);
  return node;
}

function slotOf(node: HTMLElement): HTMLElement {
  const slot = node.parentElement;
  if (!(slot instanceof HTMLElement)) throw new Error('Missing answer slot');
  return slot;
}
