import { rankedProblems } from './adaptive';
import type { RankedProblem } from './adaptive';
import { renderBarChart, renderScoreChart } from './charts';
import { formatSeconds, formatWhen } from './format';
import {
  mergeHistory,
  parseHistory,
  saveHistory,
  scoreSeries,
  serializeHistory,
  sessionScoreText,
  slowestOperations,
} from './history';
import { formatPaceValue } from './recap';
import { combinationLabel } from './settings';
import type { QuestionRecord, SessionRecord } from './types';
import { OP_LABEL } from './types';

export const RANK_PAGE = 20;

export interface SessionStore {
  sessions: SessionRecord[];
}

export interface HistoryViewElements {
  scoreChart: HTMLElement;
  barChart: HTMLElement;
  rankOperation: HTMLSelectElement;
  rankOrder: HTMLSelectElement;
  problemRank: HTMLElement;
  rankMoreButton: HTMLButtonElement;
  sessionList: HTMLElement;
  historyMessage: HTMLElement;
  importFile: HTMLInputElement;
}

export interface HistoryView {
  open(): void;
  render(): void;
  renderRank(): void;
  resetRankPage(): void;
  showMoreRank(): void;
  exportSessions(): void;
  importSessions(): void;
}

export function rankOperationValue(value: string): QuestionRecord['operation'] | 'all' {
  if (value === 'add' || value === 'sub' || value === 'mul' || value === 'div' || value === 'chain') return value;
  return 'all';
}

export function averageText(session: SessionRecord): string {
  if (session.questions.length === 0) return '—';
  const mean = session.questions.reduce((sum, question) => sum + question.timeMs, 0) / session.questions.length;
  return formatSeconds(mean);
}

export function createHistoryView(
  elements: HistoryViewElements,
  store: SessionStore,
  storage: Pick<Storage, 'setItem'>,
): HistoryView {
  const {
    scoreChart,
    barChart,
    rankOperation,
    rankOrder,
    problemRank,
    rankMoreButton,
    sessionList,
    historyMessage,
    importFile,
  } = elements;

  let rankShown = RANK_PAGE;
  let rankedCache: { sessions: SessionRecord[]; operation: string; order: string; rows: RankedProblem[] } | null = null;

  function rankedRows(): RankedProblem[] {
    const operation = rankOperationValue(rankOperation.value);
    const order = rankOrder.value === 'easiest' ? 'easiest' : 'hardest';
    if (
      rankedCache &&
      rankedCache.sessions === store.sessions &&
      rankedCache.operation === operation &&
      rankedCache.order === order
    ) {
      return rankedCache.rows;
    }
    const rows = rankedProblems(store.sessions, { operation, order });
    rankedCache = { sessions: store.sessions, operation, order, rows };
    return rows;
  }

  function render(): void {
    renderScoreChart(scoreChart, scoreSeries(store.sessions));
    renderBarChart(barChart, slowestOperations(store.sessions));
    renderRank();
    sessionList.replaceChildren();
    if (store.sessions.length === 0) {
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
      const cellEl = document.createElement('th');
      cellEl.textContent = label;
      headRow.append(cellEl);
    }
    head.append(headRow);
    const body = document.createElement('tbody');
    const ordered = [...store.sessions].sort((a, b) => b.date.localeCompare(a.date));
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

  function renderRank(): void {
    problemRank.replaceChildren();
    const rows = rankedRows();
    if (rows.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'note';
      empty.textContent =
        store.sessions.length === 0 ? 'Answer a few problems to rank them by difficulty.' : 'No matching problems yet.';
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

  return {
    open(): void {
      historyMessage.textContent = '';
      rankShown = RANK_PAGE;
      render();
    },
    render,
    renderRank,
    resetRankPage(): void {
      rankShown = RANK_PAGE;
    },
    showMoreRank(): void {
      rankShown += RANK_PAGE;
      renderRank();
    },
    exportSessions(): void {
      const blob = new Blob([serializeHistory(store.sessions)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `zetamax-history-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    },
    importSessions(): void {
      const file = importFile.files?.[0];
      importFile.value = '';
      if (!file) return;
      const reader = new FileReader();
      reader.onerror = () => {
        historyMessage.textContent = 'That file could not be read.';
      };
      reader.onload = () => {
        let incoming: SessionRecord[];
        try {
          incoming = parseHistory(String(reader.result ?? ''));
        } catch {
          historyMessage.textContent = 'That file is not a Zetamax history export.';
          return;
        }
        const merged = mergeHistory(store.sessions, incoming);
        const added = merged.length - store.sessions.length;
        try {
          saveHistory(storage, merged);
        } catch {
          historyMessage.textContent = 'History could not be saved in this browser.';
          return;
        }
        store.sessions = merged;
        render();
        historyMessage.textContent =
          added === 0 ? 'No new sessions. Those were already saved.' : `Added ${added} session${added === 1 ? '' : 's'}.`;
      };
      reader.readAsText(file);
    },
  };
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
    cell(`${formatPaceValue(row.relativeScore)}×`),
    cell(formatSeconds(row.avgMs)),
    cell(String(row.observations)),
  );
  return tr;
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
