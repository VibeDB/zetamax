/** @vitest-environment jsdom */

import { afterEach, describe, expect, it } from 'vitest';
import { createHistoryView } from '../src/history-view';
import { HISTORY_KEY, serializeHistory } from '../src/history';
import { defaultSettings } from '../src/settings';
import type { SessionRecord } from '../src/types';
import { memory } from './memory';

describe('history import errors', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('reports a read failure separately from a bad export', async () => {
    const view = mountView();
    const file = new File(['ignored'], 'history.json', { type: 'application/json' });
    const input = document.querySelector<HTMLInputElement>('#import-file');
    if (!input) throw new Error('Missing import input.');
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });

    const original = FileReader.prototype.readAsText;
    FileReader.prototype.readAsText = function readAsText(this: FileReader) {
      queueMicrotask(() => this.onerror?.(new ProgressEvent('error') as ProgressEvent<FileReader>));
    };
    try {
      view.importSessions();
      await viWait();
      expect(document.querySelector('#history-message')?.textContent).toBe('That file could not be read.');
    } finally {
      FileReader.prototype.readAsText = original;
    }
  });

  it('reports invalid JSON as a bad export', async () => {
    const view = mountView();
    await importText(view, 'not json');
    expect(document.querySelector('#history-message')?.textContent).toBe(
      'That file is not a Zetamax history export.',
    );
  });

  it('reports a storage failure after a valid export is parsed', async () => {
    const storage = memory();
    storage.setItem = () => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    };
    const view = mountView(storage);
    await importText(view, serializeHistory([session()]));
    expect(document.querySelector('#history-message')?.textContent).toBe(
      'History could not be saved in this browser.',
    );
    expect(storage.getItem(HISTORY_KEY)).toBeNull();
  });
});

function mountView(storage: Pick<Storage, 'setItem'> = memory()) {
  document.body.innerHTML = `
    <div id="score-chart"></div>
    <div id="bar-chart"></div>
    <select id="rank-operation"><option value="all">All</option></select>
    <select id="rank-order"><option value="hardest">Hardest first</option></select>
    <div id="problem-rank"></div>
    <button id="rank-more" type="button"></button>
    <div id="session-list"></div>
    <p id="history-message"></p>
    <input id="import-file" type="file" />
  `;
  return createHistoryView(
    {
      scoreChart: need('#score-chart'),
      barChart: need('#bar-chart'),
      rankOperation: need('#rank-operation') as HTMLSelectElement,
      rankOrder: need('#rank-order') as HTMLSelectElement,
      problemRank: need('#problem-rank'),
      rankMoreButton: need('#rank-more') as HTMLButtonElement,
      sessionList: need('#session-list'),
      historyMessage: need('#history-message'),
      importFile: need('#import-file') as HTMLInputElement,
    },
    { sessions: [] },
    storage,
  );
}

async function importText(view: { importSessions(): void }, text: string): Promise<void> {
  const input = document.querySelector<HTMLInputElement>('#import-file');
  if (!input) throw new Error('Missing import input.');
  const file = new File([text], 'history.json', { type: 'application/json' });
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  view.importSessions();
  await viWait();
}

function viWait(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 20);
  });
}

function need(selector: string): HTMLElement {
  const node = document.querySelector(selector);
  if (!(node instanceof HTMLElement)) throw new Error(`Missing ${selector}`);
  return node;
}

function session(): SessionRecord {
  const settings = defaultSettings();
  return {
    id: 'imported',
    date: '2026-12-09T12:00:00.000Z',
    mode: 'standard',
    settings,
    score: 1,
    durationSec: 120,
    elapsedMs: 120000,
    completed: true,
    questions: [{ problem: '2 + 2', operation: 'add', timeMs: 800, answer: 4 }],
  };
}
