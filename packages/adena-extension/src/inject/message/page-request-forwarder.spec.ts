import { forwardPageRequest } from './page-request-forwarder';

type Callback = (response?: unknown) => void;

const setupChrome = (options: { reachable?: boolean; response?: unknown; error?: string; throws?: boolean }) => {
  const runtime: { lastError?: { message: string }; sendMessage: ReturnType<typeof vi.fn> } = {
    sendMessage: vi.fn((message: { type?: string }, callback: Callback) => {
      if (options.throws) {
        throw new Error('Extension context invalidated.');
      }
      const isPing = message?.type === 'ping';
      runtime.lastError = isPing
        ? (options.reachable === false ? { message: 'unreachable' } : undefined)
        : (options.error ? { message: options.error } : undefined);
      callback(isPing ? { status: 'pong' } : options.response);
      runtime.lastError = undefined;
    }),
  };
  (globalThis as unknown as { chrome: unknown }).chrome = { runtime };
};

const pageEvent = () => {
  const postMessage = vi.fn();
  const event = {
    data: { status: 'request', key: 'k1', type: 'ADD_ESTABLISH' },
    origin: 'https://dapp.example',
    source: { postMessage },
  } as unknown as MessageEvent;
  return { event, postMessage };
};

const failure = expect.objectContaining({ key: 'k1', status: 'failure', type: 'UNEXPECTED_ERROR' });

describe('forwardPageRequest', () => {
  afterEach(() => {
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
  });

  it('posts the background answer back to the page', async () => {
    setupChrome({ response: { key: 'k1', status: 'success' } });
    const { event, postMessage } = pageEvent();

    await forwardPageRequest(event);

    expect(postMessage).toHaveBeenCalledWith({ key: 'k1', status: 'success' }, { targetOrigin: 'https://dapp.example' });
  });

  it('answers with a failure when the channel closes without a response', async () => {
    setupChrome({ error: 'The message port closed before a response was received.' });
    const { event, postMessage } = pageEvent();

    await forwardPageRequest(event);

    expect(postMessage).toHaveBeenCalledExactlyOnceWith(failure, { targetOrigin: 'https://dapp.example' });
  });

  it('answers with a failure when the background cannot be reached', async () => {
    setupChrome({ reachable: false });
    const { event, postMessage } = pageEvent();

    await forwardPageRequest(event);

    expect(postMessage).toHaveBeenCalledExactlyOnceWith(failure, { targetOrigin: 'https://dapp.example' });
  });

  it('answers with a failure when the extension context is gone', async () => {
    setupChrome({ throws: true });
    const { event, postMessage } = pageEvent();

    await forwardPageRequest(event);

    expect(postMessage).toHaveBeenCalledExactlyOnceWith(failure, { targetOrigin: 'https://dapp.example' });
  });
});
