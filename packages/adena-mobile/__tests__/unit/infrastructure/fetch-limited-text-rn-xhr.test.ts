import { fetchLimitedText } from '../../../src/infrastructure/http/fetch-limited-text';

type Listener = (args: unknown[]) => void;

const mockListeners = new Map<string, Listener>();
const mockAbortRequest = jest.fn();

const mockNetworking = {
  addListener: (name: string, listener: Listener) => {
    mockListeners.set(name, listener);

    return { remove: () => mockListeners.delete(name) };
  },
  // Answers the request with id 1 through the callback React Native passes in.
  sendRequest: (...args: unknown[]) => (args[8] as (...ids: number[]) => void)(1),
  abortRequest: (...ids: number[]) => mockAbortRequest(...ids),
};

// Stands in for the native networking module; React Native's own XMLHttpRequest runs on top of it.
jest.mock('react-native/Libraries/Network/RCTNetworking', () => ({ __esModule: true, default: mockNetworking }));

const emit = (name: string, ...args: unknown[]): void => mockListeners.get(name)?.([1, ...args]);

const URL = 'https://host.example/art.svg';
const MAX_CHUNK = 8 * 1024;

describe('fetchLimitedText on React Native XMLHttpRequest', () => {
  const originalXhr = global.XMLHttpRequest;

  beforeEach(() => {
    mockListeners.clear();
    mockAbortRequest.mockClear();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const module = require('react-native/Libraries/Network/XMLHttpRequest');

    global.XMLHttpRequest = module.default ?? module;
  });

  afterEach(() => {
    global.XMLHttpRequest = originalXhr;
  });

  // Android's readWithProgress reports the byte count from before the body was read with every chunk.
  it('aborts a streamed body past the byte limit although each chunk reports a stale progress', async () => {
    const result = fetchLimitedText(URL, { maxBytes: 512 * 1024, timeoutMs: 15_000 });
    const chunk = '€'.repeat(MAX_CHUNK / 3);

    emit('didReceiveNetworkResponse', 200, {}, URL);

    // Three-byte characters: 40 KiB of text fits the limit, the 512 KiB of bytes sent by then does not.
    for (let sent = 0; sent < 700 * 1024 && mockAbortRequest.mock.calls.length === 0; sent += MAX_CHUNK) {
      emit('didReceiveNetworkIncrementalData', chunk, 0, -1);
    }

    await expect(result).rejects.toThrow('Too large');
    expect(mockAbortRequest).toHaveBeenCalledWith(1);
  });

  it('resolves a body within the limit', async () => {
    const result = fetchLimitedText(URL, { maxBytes: 1024, timeoutMs: 15_000 });

    emit('didReceiveNetworkResponse', 200, {}, URL);
    emit('didReceiveNetworkIncrementalData', '<svg/>', 0, -1);
    emit('didCompleteNetworkResponse', '', false);

    await expect(result).resolves.toBe('<svg/>');
  });
});
