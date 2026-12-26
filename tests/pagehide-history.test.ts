/** @vitest-environment jsdom */

import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluate } from '../src/evaluate';
import { HISTORY_KEY, loadHistory } from '../src/history';

const page = readFileSync('index.html', 'utf8').replace(/<script[\s\S]*?<\/script>/, '');

describe('in-progress drills on pagehide', () => {
  afterEach(() => {
    vi.resetModules();
    localStorage.clear();
    document.body.replaceChildren();
  });

  it('archives a partial drill when answers exist', async () => {
    await openApp();
    startDrill();
    answerCurrent();
    expect(loadHistory(localStorage)).toEqual([]);
    window.dispatchEvent(new Event('pagehide'));
    const saved = loadHistory(localStorage);
    expect(saved).toHaveLength(1);
    expect(saved[0]?.completed).toBe(false);
    expect(saved[0]?.score).toBe(1);
    window.dispatchEvent(new Event('pagehide'));
    expect(loadHistory(localStorage)).toHaveLength(1);
  });

  it('does not archive when the drill has no answers', async () => {
    await openApp();
    startDrill();
    window.dispatchEvent(new Event('pagehide'));
    expect(localStorage.getItem(HISTORY_KEY)).toBeNull();
  });

  it('honors Count in History off', async () => {
    await openApp();
    const count = document.querySelector<HTMLInputElement>('#count-in-history');
    if (!count) throw new Error('Missing Count in History.');
    count.checked = false;
    count.dispatchEvent(new Event('change', { bubbles: true }));
    startDrill();
    answerCurrent();
    window.dispatchEvent(new Event('pagehide'));
    expect(loadHistory(localStorage)).toEqual([]);
  });
});

async function openApp(): Promise<void> {
  document.open();
  document.write(page);
  document.close();
  localStorage.clear();
  await import('../src/main');
}

function startDrill(): void {
  const form = document.querySelector<HTMLFormElement>('#settings-form');
  if (!form) throw new Error('Missing settings form.');
  form.requestSubmit();
  expect(document.querySelector('#screen-play')?.hasAttribute('hidden')).toBe(false);
}

function answerCurrent(): void {
  const problem = document.querySelector('#problem')?.textContent ?? '';
  const input = document.querySelector<HTMLInputElement>('#answer');
  if (!input) throw new Error('Missing answer field.');
  input.value = String(evaluate(problem));
  input.dispatchEvent(new Event('input', { bubbles: true }));
  expect(document.querySelector('#score')?.textContent).toBe('1');
}
