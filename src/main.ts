import { renderBarChart, renderScoreChart } from './charts';
import { buildProfile, generateDrillProblem, rankedProblems, recentProblems } from './adaptive';
import type { RankedProblem } from './adaptive';
import { drillEnding, durationChoice, escapeAction } from './duration';
import { formatClock, formatDuration, formatSeconds, formatWhen } from './format';
import {
  countedHistory,
  loadHistory,
  mergeHistory,
  parseHistory,
  saveHistory,
  scoreSeries,
  serializeHistory,
  sessionScoreText,
  slowestOperations,
} from './history';
import {
  confirmKeyboardAnswer,
  editRejectedAnswer,
  isKeyboardConfirmKey,
  startsNextAnswer,
} from './keyboard-confirm';
import type { KeyboardAnswer } from './keyboard-confirm';
import { drillRecap, formatTwoMinuteAverage } from './recap';
import {
  cloneSettings,
  combinationLabel,
  countInHistoryEnabled,
  loadSettings,
  matchingPreset,
  PRESETS,
  saveSettings,
  settingsError,
} from './settings';
import type { QuestionRecord, SessionRecord, Settings } from './types';
import { OPERATIONS, OPERATORS, OP_LABEL } from './types';
import type { Operation, Operator } from './types';
import { isCloudEngine, loadVoiceKeys, loadVoicePrefs, saveVoiceKey, saveVoicePrefs } from './voice-prefs';
import type { VoiceEngineId } from './voice-prefs';
import { VoiceInput, loadVoiceEnabled, saveVoiceEnabled } from './voice';
import type { VoiceSnapshot } from './voice';
import { answerTone } from './voice-type';
import type { AnswerTone } from './voice-type';

type ScreenName = 'settings' | 'play' | 'end' | 'history';

interface LiveProblem {
  prompt: string;
  answer: number;
  operation: QuestionRecord['operation'];
  shownAt: number;
}

interface Live {
  settings: Settings;
  startedAt: number;
  endsAt: number;
  questions: QuestionRecord[];
  adaptiveQuestions: QuestionRecord[];
  current: LiveProblem;
  distracted: boolean;
}

const screens: Record<ScreenName, HTMLElement> = {
  settings: must('screen-settings'),
  play: must('screen-play'),
  end: must('screen-end'),
  history: must('screen-history'),
};

const form = must<HTMLFormElement>('settings-form');
const presetSelect = must<HTMLSelectElement>('preset');
const durationInput = must<HTMLSelectElement>('duration');
const adaptiveInput = must<HTMLInputElement>('adaptive-enabled');
const countInHistoryInput = must<HTMLInputElement>('count-in-history');
const opCountInput = must<HTMLInputElement>('op-count');
const operandMinInput = must<HTMLInputElement>('operand-min');
const operandMaxInput = must<HTMLInputElement>('operand-max');
const standardFields = must('standard-fields');
const chainFields = must('chain-fields');
const formError = must('form-error');
const voiceInput = must<HTMLInputElement>('voice-enabled');
const voiceNote = must('voice-note');
const voiceOptions = must('voice-options');
const voiceEngine = must<HTMLSelectElement>('voice-engine');
const voiceKeyField = must('voice-key-field');
const voiceKey = must<HTMLInputElement>('voice-key');
const voiceSetupStatus = must('voice-setup-status');
const startButton = must<HTMLButtonElement>('start');
const openHistoryButton = must<HTMLButtonElement>('open-history');
const playBand = must('play-band');
const equation = must('equation');
const problemEl = must('problem');
const answerInput = must<HTMLInputElement>('answer');
const answerCaret = must('answer-caret');
const answerSlot = slotOf(answerInput);
const voiceLive = must('voice-live');
const voiceLiveText = must('voice-live-text');
const voiceLiveOff = must<HTMLButtonElement>('voice-live-off');
const scoreEl = must('score');
const timerEl = must('timer');
const endScore = must('end-score');
const endDetail = must('end-detail');
const endPace = must('end-pace');
const endHistoryNote = must('end-history-note');
const endOps = must('end-ops');
const endSlow = must('end-slow');
const againButton = must<HTMLButtonElement>('again');
const endSettingsButton = must<HTMLButtonElement>('end-settings');
const endHistoryButton = must<HTMLButtonElement>('end-history');
const historyBackButton = must<HTMLButtonElement>('history-back');
const exportButton = must<HTMLButtonElement>('export-history');
const importButton = must<HTMLButtonElement>('import-history');
const importFile = must<HTMLInputElement>('import-file');
const historyMessage = must('history-message');
const scoreChart = must('score-chart');
const barChart = must('bar-chart');
const rankOperation = must<HTMLSelectElement>('rank-operation');
const rankOrder = must<HTMLSelectElement>('rank-order');
const problemRank = must('problem-rank');
const rankMoreButton = must<HTMLButtonElement>('rank-more');
const sessionList = must('session-list');

let settings = loadSettings(localStorage);
let sessions = loadHistory(localStorage);
let screen: ScreenName = 'settings';
let live: Live | null = null;
let timerId = 0;
let filling = false;
let voicing = false;
let answerRejected = false;
let voiceEnabled = loadVoiceEnabled(localStorage);
let voicePrefs = loadVoicePrefs(localStorage);
let voiceView: VoiceSnapshot = { phase: 'idle', progress: null, heard: '', message: '' };
let minusWidth: { font: string; ch: number } | null = null;
const RANK_PAGE = 20;
let rankShown = RANK_PAGE;

const voice = new VoiceInput(
  (snapshot) => {
    voiceView = snapshot;
    renderVoice();
  },
  paintSpoken,
  (value) => acceptCurrent(value),
  setAnswerTone,
);

buildPresetOptions();
form.addEventListener('submit', (event) => {
  event.preventDefault();
  submitSettings();
});
form.addEventListener('input', onFormEdit);
form.addEventListener('change', onFormEdit);
openHistoryButton.addEventListener('click', () => show('history'));
againButton.addEventListener('click', () => restart());
endSettingsButton.addEventListener('click', () => show('settings'));
endHistoryButton.addEventListener('click', () => show('history'));
historyBackButton.addEventListener('click', () => show('settings'));
exportButton.addEventListener('click', exportSessions);
importButton.addEventListener('click', () => importFile.click());
importFile.addEventListener('change', importSessions);
rankOperation.addEventListener('change', () => {
  rankShown = RANK_PAGE;
  renderProblemRank();
});
rankOrder.addEventListener('change', () => {
  rankShown = RANK_PAGE;
  renderProblemRank();
});
rankMoreButton.addEventListener('click', () => {
  rankShown += RANK_PAGE;
  renderProblemRank();
});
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
  if (live && live.questions.length > 0) {
    archive(live, false);
    live = null;
    stopTimer();
  }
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
answerInput.addEventListener('keyup', placeCaret);
answerInput.addEventListener('click', placeCaret);
answerInput.addEventListener('blur', () => {
  if (screen === 'play') requestAnimationFrame(() => answerInput.focus());
});
document.addEventListener('selectionchange', () => {
  if (screen === 'play' && document.activeElement === answerInput) placeCaret();
});
window.addEventListener('resize', () => {
  if (screen === 'play') fitEquation();
});
document.addEventListener('keydown', onKeyDown, true);
document.addEventListener('visibilitychange', markDistractedQuestion);
window.addEventListener('blur', markDistractedQuestion);

show('settings');

function onKeyDown(event: KeyboardEvent): void {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (screen === 'play' && editsAnswer(event.key)) voice.noteTyped();

  if (screen === 'play' && live && isKeyboardConfirmKey(event.code)) {
    event.preventDefault();
    voice.noteTyped();
    confirmTypedAnswer();
    return;
  }

  if (screen === 'play' && answerRejected && applyRejectedKey(event)) return;

  if (event.key === 'Escape') {
    event.preventDefault();
    const action = escapeAction(screen, event.repeat);
    if (action === 'finish') finish('escape');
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
  settings = readForm();
  const error = settingsError(settings);
  if (error) {
    formError.textContent = error;
    return;
  }
  saveSettings(localStorage, settings);
  try {
    begin(settings);
  } catch {
    formError.textContent = 'These settings cannot make a fair problem. Widen the ranges or enable another operation.';
    show('settings');
  }
}

function begin(current: Settings): void {
  const snapshot = cloneSettings(current);
  const first = makeProblem(snapshot);
  const now = performance.now();
  stopTimer();
  live = {
    settings: snapshot,
    startedAt: now,
    endsAt: snapshot.durationSec === null ? Number.POSITIVE_INFINITY : now + snapshot.durationSec * 1000,
    questions: [],
    adaptiveQuestions: [],
    distracted: false,
    current: {
      prompt: first.prompt,
      answer: first.answer,
      operation: first.operation,
      shownAt: now,
    },
  };
  show('play');
  renderLive();
  timerId = window.setInterval(tick, 100);
  tick();
}

function restart(): void {
  if (screen === 'play' && live && live.questions.length > 0) {
    archive(live, false);
  }
  voice.stop();
  stopTimer();
  live = null;
  const error = settingsError(settings);
  if (error) {
    formError.textContent = error;
    show('settings');
    return;
  }
  try {
    begin(settings);
  } catch {
    formError.textContent = 'These settings cannot make a fair problem. Widen the ranges or enable another operation.';
    show('settings');
  }
}

function finish(reason: 'time' | 'escape'): void {
  if (!live) return;
  const session = live;
  live = null;
  stopTimer();
  const { completed } = drillEnding(reason, session.settings.durationSec);
  const saved = archive(session, completed);
  renderEnd(saved);
  show('end');
}

function advance(): void {
  if (!live) return;
  try {
    const next = makeProblem(live.settings);
    live.current = {
      prompt: next.prompt,
      answer: next.answer,
      operation: next.operation,
      shownAt: performance.now(),
    };
    renderLive();
    voice.setTarget(live.current.answer);
  } catch {
    finish('escape');
  }
}

function tick(): void {
  if (!live) return;
  renderTimer();
  if (live.settings.durationSec !== null && performance.now() >= live.endsAt) finish('time');
}

function renderTimer(): void {
  if (!live) return;
  const elapsed = performance.now() - live.startedAt;
  timerEl.textContent =
    live.settings.durationSec === null ? formatClock(elapsed) : formatClock(live.endsAt - performance.now());
}

function onAnswer(): void {
  if (voicing || !live) return;
  voice.noteTyped();
  if (answerRejected) {
    writeKeyboardAnswer(readKeyboardAnswer());
    return;
  }
  const clean = sanitize(answerInput.value);
  if (clean !== answerInput.value) {
    answerInput.value = clean;
    answerInput.setSelectionRange(clean.length, clean.length);
  }
  placeCaret();
  fitEquation();
  const typed = readTyped(clean);
  setAnswerTone(answerTone('keyboard', typed === null ? 'typing' : 'ready', typed ?? 0, live.current.answer));
  if (typed === null || typed !== live.current.answer) return;
  acceptCurrent(live.current.answer);
}

function confirmTypedAnswer(): void {
  if (!live) return;
  const next = confirmKeyboardAnswer(readKeyboardAnswer());
  if (!next.rejected) return;
  writeKeyboardAnswer(next);
}

function applyRejectedKey(event: KeyboardEvent): boolean {
  if (event.key !== 'Backspace' && event.key !== 'Delete' && !startsNextAnswer(event.key)) return false;
  event.preventDefault();
  writeKeyboardAnswer(editRejectedAnswer(readKeyboardAnswer(), event.key));
  if (startsNextAnswer(event.key)) onAnswer();
  return true;
}

function readKeyboardAnswer(): KeyboardAnswer {
  return { value: sanitize(answerInput.value), rejected: answerRejected };
}

function writeKeyboardAnswer(answer: KeyboardAnswer): void {
  answerRejected = answer.rejected;
  answerInput.value = answer.value;
  answerInput.setSelectionRange(answer.value.length, answer.value.length);
  paintKeyboardAnswer();
}

function paintKeyboardAnswer(): void {
  setAnswerTone(answerRejected ? 'wrong' : 'none');
  placeCaret();
  fitEquation();
}

function paintSpoken(text: string): void {
  if (!live || screen !== 'play') return;
  answerRejected = false;
  voicing = true;
  answerInput.value = text;
  answerInput.setSelectionRange(text.length, text.length);
  placeCaret();
  fitEquation();
  voicing = false;
}

function acceptCurrent(answer: number): void {
  if (!live || live.current.answer !== answer) return;
  const record = {
    problem: live.current.prompt,
    operation: live.current.operation,
    timeMs: Math.max(0, Math.round(performance.now() - live.current.shownAt)),
    answer: live.current.answer,
  };
  live.questions.push(record);
  if (!live.distracted) live.adaptiveQuestions.push(record);
  scoreEl.textContent = String(live.questions.length);
  if (live.settings.durationSec !== null && performance.now() >= live.endsAt) {
    finish('time');
    return;
  }
  advance();
}

function renderLive(): void {
  if (!live) return;
  live.distracted = false;
  problemEl.textContent = live.current.prompt;
  answerRejected = false;
  answerInput.value = '';
  setAnswerTone('none');
  placeCaret();
  scoreEl.textContent = String(live.questions.length);
  renderTimer();
  fitEquation();
  answerInput.focus();
}

function fitEquation(): void {
  const style = getComputedStyle(playBand);
  const available = playBand.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  if (available <= 0) return;
  equation.style.fontSize = '';
  let px = parseFloat(getComputedStyle(equation).fontSize);
  while (px > 10 && equation.scrollWidth > available) {
    px -= 2;
    equation.style.fontSize = `${px}px`;
  }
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

function archive(session: Live, completed: boolean): SessionRecord {
  const record: SessionRecord = {
    id: crypto.randomUUID(),
    date: new Date().toISOString(),
    mode: session.settings.mode,
    settings: session.settings,
    score: session.questions.length,
    durationSec: session.settings.durationSec,
    elapsedMs: Math.max(0, Math.round(performance.now() - session.startedAt)),
    completed,
    questions: session.questions.map((question) => ({ ...question })),
  };
  const count = countInHistoryEnabled(session.settings);
  sessions = countedHistory(sessions, record, count);
  if (count) {
    try {
      saveHistory(localStorage, sessions);
    } catch {
      // The run stays available until the page is closed.
    }
  }
  return record;
}

function makeProblem(current: Settings): { prompt: string; answer: number; operation: QuestionRecord['operation'] } {
  const liveQuestions = live?.questions ?? [];
  const profile = buildProfile(sessions, live?.adaptiveQuestions ?? []);
  const recent = recentProblems(liveQuestions.map((question) => question.problem));
  return generateDrillProblem(current, Math.random, profile, recent);
}

function show(next: ScreenName): void {
  screen = next;
  for (const name of Object.keys(screens) as ScreenName[]) {
    screens[name].hidden = name !== next;
  }
  if (next === 'settings') {
    fillForm(settings);
    renderVoiceOptions();
    startButton.focus();
  } else if (next === 'play') {
    answerInput.focus();
  } else if (next === 'end') {
    againButton.focus();
  } else {
    historyMessage.textContent = '';
    rankShown = RANK_PAGE;
    renderHistory();
    historyBackButton.focus();
  }
  renderVoice();
  syncVoice();
}

function renderHistory(): void {
  renderScoreChart(scoreChart, scoreSeries(sessions));
  renderBarChart(barChart, slowestOperations(sessions));
  renderProblemRank();
  sessionList.replaceChildren();
  if (sessions.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'note';
    empty.textContent = 'No sessions yet.';
    sessionList.append(empty);
    return;
  }

  const table = document.createElement('table');
  table.className = 'sessions';
  const head = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const label of ['When', 'Setup', 'Score', 'Average']) {
    const cell = document.createElement('th');
    cell.textContent = label;
    headRow.append(cell);
  }
  head.append(headRow);
  const body = document.createElement('tbody');
  const ordered = [...sessions].sort((a, b) => b.date.localeCompare(a.date));
  for (const session of ordered) {
    const row = document.createElement('tr');
    row.append(
      cell(formatWhen(session.date)),
      setupCell(session),
      cell(sessionScoreText(session)),
      cell(averageText(session)),
    );
    body.append(row);
  }
  table.append(head, body);
  sessionList.append(table);
}

function renderProblemRank(): void {
  problemRank.replaceChildren();
  const operation = rankOperationValue(rankOperation.value);
  const order = rankOrder.value === 'easiest' ? 'easiest' : 'hardest';
  const rows = rankedProblems(sessions, { operation, order });
  if (rows.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'note';
    empty.textContent =
      sessions.length === 0 ? 'Answer a few problems to rank them by difficulty.' : 'No matching problems yet.';
    problemRank.append(empty);
    rankMoreButton.hidden = true;
    return;
  }

  const shown = rows.slice(0, rankShown);
  const table = document.createElement('table');
  table.className = 'sessions rank-table';
  const head = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const label of ['Problem', 'Answer', 'Difficulty', 'Average', 'Seen']) {
    const header = document.createElement('th');
    header.textContent = label;
    headRow.append(header);
  }
  head.append(headRow);
  const body = document.createElement('tbody');
  for (const row of shown) {
    body.append(rankRow(row));
  }
  table.append(head, body);
  problemRank.append(table);
  rankMoreButton.hidden = shown.length >= rows.length;
}

function rankRow(row: RankedProblem): HTMLTableRowElement {
  const tr = document.createElement('tr');
  const problem = document.createElement('td');
  const text = document.createElement('div');
  text.textContent = row.problem;
  const kind = document.createElement('div');
  kind.className = 'setup';
  kind.textContent = OP_LABEL[row.operation];
  problem.append(text, kind);
  tr.append(
    problem,
    cell(String(row.answer)),
    cell(`${formatDifficulty(row.relativeScore)}×`),
    cell(formatSeconds(row.avgMs)),
    cell(String(row.observations)),
  );
  return tr;
}

function formatDifficulty(score: number): string {
  const rounded = Math.round(score * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function rankOperationValue(value: string): QuestionRecord['operation'] | 'all' {
  if (value === 'add' || value === 'sub' || value === 'mul' || value === 'div' || value === 'chain') return value;
  return 'all';
}

function setupCell(session: SessionRecord): HTMLTableCellElement {
  const cellEl = document.createElement('td');
  const label = document.createElement('div');
  label.className = 'setup';
  label.textContent = combinationLabel(session.settings);
  cellEl.append(label);
  if (session.questions.length === 0) return cellEl;
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = `${session.questions.length} problem${session.questions.length === 1 ? '' : 's'}`;
  const list = document.createElement('ol');
  list.className = 'questions';
  for (const question of session.questions) {
    const item = document.createElement('li');
    const text = document.createElement('span');
    text.textContent = question.problem;
    const time = document.createElement('span');
    time.className = 'q-time';
    time.textContent = formatSeconds(question.timeMs);
    item.append(text, time);
    list.append(item);
  }
  details.append(summary, list);
  cellEl.append(details);
  return cellEl;
}

function cell(text: string): HTMLTableCellElement {
  const node = document.createElement('td');
  node.textContent = text;
  return node;
}

function averageText(session: SessionRecord): string {
  if (session.questions.length === 0) return '—';
  const mean = session.questions.reduce((sum, question) => sum + question.timeMs, 0) / session.questions.length;
  return formatSeconds(mean);
}

function exportSessions(): void {
  const blob = new Blob([serializeHistory(sessions)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `zetamax-history-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function importSessions(): void {
  const file = importFile.files?.[0];
  importFile.value = '';
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const incoming = parseHistory(String(reader.result ?? ''));
      const merged = mergeHistory(sessions, incoming);
      const added = merged.length - sessions.length;
      sessions = merged;
      saveHistory(localStorage, sessions);
      renderHistory();
      historyMessage.textContent =
        added === 0 ? 'No new sessions. Those were already saved.' : `Added ${added} session${added === 1 ? '' : 's'}.`;
    } catch {
      historyMessage.textContent = 'That file is not a Zetamax history export.';
    }
  };
  reader.readAsText(file);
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
  if (screen === 'play' && live && voiceEnabled) {
    void voice.start(live.current.answer);
    return;
  }
  voice.stop();
}

function onFormEdit(event: Event): void {
  if (filling) return;
  const target = event.target;
  if (target === voiceInput || target === voiceEngine || target === voiceKey) return;
  if (target === presetSelect) {
    if (presetSelect.value === 'custom') return;
    const preset = PRESETS.find((item) => item.id === presetSelect.value);
    if (!preset) return;
    const adaptive = settings.adaptive;
    const countInHistory = countInHistoryEnabled(settings);
    settings = cloneSettings(preset.settings);
    settings.adaptive = adaptive;
    settings.countInHistory = countInHistory;
    fillForm(settings);
    saveSettings(localStorage, settings);
    formError.textContent = '';
    return;
  }
  settings = readForm();
  presetSelect.value = matchingPreset(settings)?.id ?? 'custom';
  updateModeVisibility();
  formError.textContent = '';
  if (!settingsError(settings)) saveSettings(localStorage, settings);
}

function buildPresetOptions(): void {
  const custom = document.createElement('option');
  custom.value = 'custom';
  custom.textContent = 'Custom';
  presetSelect.append(custom);
  for (const preset of PRESETS) {
    const option = document.createElement('option');
    option.value = preset.id;
    option.textContent = preset.name;
    presetSelect.append(option);
  }
}

function fillForm(value: Settings): void {
  filling = true;
  durationInput.value = value.durationSec === null ? 'inf' : String(durationChoice(value.durationSec));
  adaptiveInput.checked = value.adaptive === true;
  countInHistoryInput.checked = countInHistoryEnabled(value);
  for (const operation of OPERATIONS) {
    const row = opRow(operation);
    field(row, 'enabled').checked = value.standard.enabled[operation];
    const range = value.standard.ranges[operation];
    field(row, 'leftMin').value = String(range.leftMin);
    field(row, 'leftMax').value = String(range.leftMax);
    field(row, 'rightMin').value = String(range.rightMin);
    field(row, 'rightMax').value = String(range.rightMax);
  }
  opCountInput.value = String(value.chain.opCount);
  operandMinInput.value = String(value.chain.min);
  operandMaxInput.value = String(value.chain.max);
  for (const operator of OPERATORS) {
    operatorBox(operator).checked = value.chain.operators[operator];
  }
  radio('mode', value.mode);
  radio('parentheses', value.chain.parentheses ? 'on' : 'off');
  presetSelect.value = matchingPreset(value)?.id ?? 'custom';
  updateModeVisibility();
  filling = false;
}

function readForm(): Settings {
  const enabled = {} as Settings['standard']['enabled'];
  const ranges = {} as Settings['standard']['ranges'];
  for (const operation of OPERATIONS) {
    const row = opRow(operation);
    enabled[operation] = field(row, 'enabled').checked;
    ranges[operation] = {
      leftMin: readNum(field(row, 'leftMin')),
      leftMax: readNum(field(row, 'leftMax')),
      rightMin: readNum(field(row, 'rightMin')),
      rightMax: readNum(field(row, 'rightMax')),
    };
  }
  const operators = {} as Settings['chain']['operators'];
  for (const operator of OPERATORS) operators[operator] = operatorBox(operator).checked;
  const modeInput = document.querySelector<HTMLInputElement>('input[name="mode"]:checked');
  const parenInput = document.querySelector<HTMLInputElement>('input[name="parentheses"]:checked');
  const mode = modeInput?.value === 'chain' ? 'chain' : 'standard';
  return {
    mode,
    durationSec: readDuration(durationInput.value),
    adaptive: adaptiveInput.checked,
    countInHistory: countInHistoryInput.checked,
    standard: { enabled, ranges },
    chain: {
      opCount: readNum(opCountInput),
      min: readNum(operandMinInput),
      max: readNum(operandMaxInput),
      parentheses: parenInput?.value === 'on',
      operators,
    },
  };
}

function updateModeVisibility(): void {
  const chain = document.querySelector<HTMLInputElement>('input[name="mode"]:checked')?.value === 'chain';
  standardFields.hidden = chain;
  chainFields.hidden = !chain;
}

function opRow(operation: Operation): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-op="${operation}"]`);
  if (!row) throw new Error(`Missing operation row ${operation}`);
  return row;
}

function field(row: ParentNode, name: string): HTMLInputElement {
  const input = row.querySelector<HTMLInputElement>(`[data-field="${name}"]`);
  if (!input) throw new Error(`Missing field ${name}`);
  return input;
}

function operatorBox(operator: Operator): HTMLInputElement {
  for (const input of document.querySelectorAll<HTMLInputElement>('[data-operator]')) {
    if (input.dataset.operator === operator) return input;
  }
  throw new Error(`Missing operator ${operator}`);
}

function radio(name: string, value: string): void {
  const input = document.querySelector<HTMLInputElement>(`input[name="${name}"][value="${value}"]`);
  if (input) input.checked = true;
}

function readDuration(value: string): number | null {
  if (value === 'inf') return null;
  const parsed = Number(value);
  return durationChoice(Number.isFinite(parsed) ? parsed : 120);
}

function readNum(input: HTMLInputElement): number {
  if (input.value.trim() === '') return Number.NaN;
  return Math.round(Number(input.value));
}

function setAnswerTone(tone: AnswerTone): void {
  answerSlot.classList.toggle('answer-correct', tone === 'correct');
  answerSlot.classList.toggle('answer-wrong', tone === 'wrong');
}

function placeCaret(): void {
  const value = answerInput.value;
  const length = value.length;
  const index =
    answerInput.selectionDirection === 'backward'
      ? (answerInput.selectionStart ?? 0)
      : (answerInput.selectionEnd ?? length);
  answerInput.style.width = `calc(${Math.max(textCh(value), 7)}ch + 2px)`;
  answerCaret.style.transform = `translateX(${textCh(value.slice(0, index))}ch)`;
}

function textCh(text: string): number {
  if (!text.includes('-')) return text.length;
  let width = 0;
  for (const char of text) width += char === '-' ? minusCh() : 1;
  return width;
}

function minusCh(): number {
  const computed = getComputedStyle(answerInput);
  const font = `${computed.font}|${computed.fontVariantNumeric}`;
  if (minusWidth?.font === font) return minusWidth.ch;
  const probe = document.createElement('span');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  probe.style.whiteSpace = 'pre';
  probe.style.font = computed.font;
  probe.style.fontVariantNumeric = computed.fontVariantNumeric;
  probe.textContent = '0';
  document.body.append(probe);
  const digit = probe.getBoundingClientRect().width;
  probe.textContent = '-';
  const minus = probe.getBoundingClientRect().width;
  probe.remove();
  const ch = digit > 0 ? minus / digit : 1;
  minusWidth = { font, ch };
  return ch;
}

function editsAnswer(key: string): boolean {
  if (key === 'Backspace' || key === 'Delete' || key === '-' || key === 'ArrowLeft' || key === 'ArrowRight') {
    return true;
  }
  return key === 'Home' || key === 'End' || (key.length === 1 && key >= '0' && key <= '9');
}

function readTyped(clean: string): number | null {
  if (!/^-?\d+$/.test(clean)) return null;
  const value = Number(clean);
  if (!Number.isSafeInteger(value) || Object.is(value, -0)) return null;
  return value;
}

function sanitize(raw: string): string {
  const negative = raw.startsWith('-');
  const digits = raw.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  if (!digits) return negative ? '-' : '';
  return `${negative ? '-' : ''}${digits}`;
}

function markDistractedQuestion(): void {
  if (screen !== 'play' || !live) return;
  if (document.visibilityState === 'hidden' || !document.hasFocus()) live.distracted = true;
}

function stopTimer(): void {
  window.clearInterval(timerId);
  timerId = 0;
}

function must<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing #${id}`);
  return node as T;
}

function slotOf(node: HTMLElement): HTMLElement {
  const slot = node.parentElement;
  if (!(slot instanceof HTMLElement)) throw new Error('Missing answer slot');
  return slot;
}
