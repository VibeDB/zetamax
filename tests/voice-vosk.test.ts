/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from 'vitest';

describe('vosk model load', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.resetModules();
    vi.doUnmock('vosk-browser');
  });

  it('lets a later enable finish after the first wait is aborted', async () => {
    let releaseDownload: (() => void) | undefined;
    const downloadGate = new Promise<void>((resolve) => {
      releaseDownload = resolve;
    });
    const zip = new Blob(['vosk-model'], { type: 'application/zip' });

    vi.stubGlobal('caches', {
      open: async () => ({
        match: async () => undefined,
        put: async () => undefined,
      }),
    });
    vi.stubGlobal(
      'fetch',
      async () => {
        await downloadGate;
        return new Response(zip, {
          status: 200,
          headers: { 'Content-Type': 'application/zip', 'Content-Length': String(zip.size) },
        });
      },
    );
    URL.createObjectURL = () => 'blob:vosk-model';
    URL.revokeObjectURL = () => undefined;
    vi.doMock('vosk-browser', () => ({
      Model: class {
        ready = true;
        on(event: string, listener: (message: { event: string; result?: boolean }) => void): void {
          if (event === 'load') queueMicrotask(() => listener({ event: 'load', result: true }));
        }
        terminate(): void {}
      },
    }));

    const { prepareVosk } = await import('../src/voice-vosk');
    const first = new AbortController();
    const firstWait = prepareVosk(() => undefined, first.signal);
    first.abort();
    await expect(firstWait).rejects.toMatchObject({ name: 'AbortError' });

    const second = new AbortController();
    const statuses: string[] = [];
    const secondWait = prepareVosk((snapshot) => statuses.push(snapshot.message), second.signal);
    releaseDownload?.();
    await secondWait;
    expect(statuses).toContain('French model ready');
  });
});
