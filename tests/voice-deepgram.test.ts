/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/voice-audio', () => ({
  startMicTap: async () => ({
    mic: {
      stop: async () => undefined,
    },
    tap: {
      stop(): void {},
    },
  }),
}));

class FakeSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  readyState = FakeSocket.CONNECTING;
  onopen: ((event: Event) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  close = vi.fn(() => {
    this.readyState = FakeSocket.CLOSED;
    this.onclose?.({ code: 1000, reason: '' });
  });
  send = vi.fn();

  constructor() {
    queueMicrotask(() => {
      this.readyState = FakeSocket.OPEN;
      this.onopen?.(new Event('open'));
    });
  }
}

describe('Deepgram socket teardown', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('closes a socket that is still connecting', async () => {
    const sockets: FakeSocket[] = [];
    vi.stubGlobal(
      'WebSocket',
      class extends FakeSocket {
        constructor() {
          super();
          sockets.push(this);
        }
      },
    );

    const { DeepgramSession } = await import('../src/voice-deepgram');
    const session = new DeepgramSession(
      {
        onTranscript: () => undefined,
        onStatus: () => undefined,
      },
      'dg-test',
    );
    await session.start();
    expect(sockets).toHaveLength(1);
    const socket = sockets[0]!;
    socket.readyState = FakeSocket.CONNECTING;
    session.stop();
    await vi.waitFor(() => expect(socket.close).toHaveBeenCalled());
  });
});
