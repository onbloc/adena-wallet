import { GnoJSONRPCProvider } from '@gnolang/gno-js-client';

import {
  createCachedGnoProviderFactory,
  createNoRedirectGnoProviderFactory,
  DEFAULT_GNO_RPC_TIMEOUT_MS,
  GnoRpcTimeoutError,
  NoRedirectPost,
  NoRedirectRpcClient,
  withReadTimeout,
} from '../../../../../src/repositories/chain/gno/gno-provider';

const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

describe('createCachedGnoProviderFactory', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('creates one provider per RPC url', async () => {
    const create = jest.spyOn(GnoJSONRPCProvider, 'create').mockImplementation(async url => ({ url }) as unknown as GnoJSONRPCProvider);
    const factory = createCachedGnoProviderFactory();

    const first = factory('https://a');

    expect(factory('https://a')).toBe(first);
    await expect(first).resolves.toEqual({ url: 'https://a' });
    await expect(factory('https://b')).resolves.toEqual({ url: 'https://b' });
    expect(create.mock.calls.map(([url]) => url)).toEqual(['https://a', 'https://b']);
  });

  it('keeps caches independent between factories', () => {
    jest.spyOn(GnoJSONRPCProvider, 'create').mockImplementation(async () => ({}) as GnoJSONRPCProvider);

    expect(createCachedGnoProviderFactory()('https://a')).not.toBe(createCachedGnoProviderFactory()('https://a'));
  });

  it('evicts failed connections so the next call retries', async () => {
    const create = jest.spyOn(GnoJSONRPCProvider, 'create')
      .mockRejectedValueOnce(new Error('dial failed'))
      .mockResolvedValueOnce({ ok: true } as unknown as GnoJSONRPCProvider);
    const factory = createCachedGnoProviderFactory();

    await expect(factory('https://a')).rejects.toThrow('dial failed');
    await expect(factory('https://a')).resolves.toEqual({ ok: true });
    expect(create).toHaveBeenCalledTimes(2);
  });
});

describe('RPC timeouts', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const stalled = () => ({
    evaluateExpression: jest.fn(() => never<string>()),
    getFunctionSignatures: jest.fn(() => never<unknown[]>()),
    abciQuery: jest.fn(() => never<unknown>()),
    sendTransaction: jest.fn(() => never<unknown>()),
    waitForTransaction: jest.fn(() => never<unknown>()),
    ready: jest.fn(async (value: string) => `ok:${value}`),
    label: 'provider',
  });

  it('rejects stalled read calls with a typed timeout error', async () => {
    const provider = withReadTimeout(stalled(), 1_000);
    const reads = [provider.evaluateExpression(), provider.getFunctionSignatures(), provider.abciQuery()];

    reads.forEach(read => read.catch(() => undefined));
    jest.advanceTimersByTime(1_000);

    for (const read of reads) {
      await expect(read).rejects.toBeInstanceOf(GnoRpcTimeoutError);
    }

    await expect(reads[0]).rejects.toMatchObject({ operation: 'evaluateExpression', timeoutMs: 1_000 });
  });

  it('leaves broadcasts and tx waits unbounded at this layer, and passes other members through', async () => {
    const raw = stalled();
    const provider = withReadTimeout(raw, 1_000);
    const settled = jest.fn();

    provider.sendTransaction().then(settled, settled);
    provider.waitForTransaction().then(settled, settled);
    jest.advanceTimersByTime(60_000);
    await Promise.resolve();

    expect(settled).not.toHaveBeenCalled();
    expect(provider.sendTransaction).toBe(raw.sendTransaction);
    expect(provider.label).toBe('provider');
    await expect(provider.ready('x')).resolves.toBe('ok:x');
  });

  it('resolves fast reads and keeps their errors', async () => {
    const provider = withReadTimeout({
      evaluateExpression: jest.fn(async () => 'value'),
      getFunctionSignatures: jest.fn(async () => {
        throw new Error('boom');
      }),
    }, 1_000);

    await expect(provider.evaluateExpression()).resolves.toBe('value');
    await expect(provider.getFunctionSignatures()).rejects.toThrow('boom');
  });

  it('bounds the connection probe and the provider reads from the cached factory', async () => {
    jest.spyOn(GnoJSONRPCProvider, 'create')
      .mockImplementationOnce(() => never())
      .mockResolvedValueOnce(stalled() as unknown as GnoJSONRPCProvider);
    const factory = createCachedGnoProviderFactory();
    const first = factory('https://a');

    first.catch(() => undefined);
    jest.advanceTimersByTime(DEFAULT_GNO_RPC_TIMEOUT_MS);
    await expect(first).rejects.toMatchObject({ operation: 'connect' });

    const provider = await factory('https://a');
    const read = provider.evaluateExpression('pkg', 'X()');

    read.catch(() => undefined);
    jest.advanceTimersByTime(DEFAULT_GNO_RPC_TIMEOUT_MS);
    await expect(read).rejects.toBeInstanceOf(GnoRpcTimeoutError);
  });
});

// The native side refuses redirects and hands back the 3xx; this layer must fail on it without another request.
describe('no-redirect transport', () => {
  const URL = 'https://rpc.example';
  const REQUEST = { jsonrpc: '2.0' as const, id: 1, method: 'status', params: {} };
  const postOf = (...responses: Array<{ status: number; body: string }>) => {
    const post = jest.fn<ReturnType<NoRedirectPost>, Parameters<NoRedirectPost>>();

    responses.forEach(response => post.mockResolvedValueOnce(response));
    return post;
  };

  it('posts the JSON-RPC request to exactly its URL and returns the result', async () => {
    const post = postOf({ status: 200, body: JSON.stringify({ jsonrpc: '2.0', id: 1, result: { ok: true } }) });

    await expect(new NoRedirectRpcClient(URL, post, 5_000).execute(REQUEST)).resolves.toMatchObject({ result: { ok: true } });
    expect(post).toHaveBeenCalledWith(URL, JSON.stringify(REQUEST), 5_000);
  });

  it.each([301, 302, 303, 307, 308])('fails on a %i redirect after a single request', async (status) => {
    const post = postOf({ status, body: '' });

    await expect(new NoRedirectRpcClient(URL, post, 5_000).execute(REQUEST)).rejects.toThrow(`Bad status on response: ${status}`);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('fails on server and JSON-RPC errors', async () => {
    const post = postOf({ status: 500, body: '' }, { status: 200, body: JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -1, message: 'boom' } }) });
    const client = new NoRedirectRpcClient(URL, post, 5_000);

    await expect(client.execute(REQUEST)).rejects.toThrow('Bad status on response: 500');
    await expect(client.execute(REQUEST)).rejects.toThrow('boom');
  });

  it('sends a provider\'s simulation through it once, without a connect probe, and fails on a redirect', async () => {
    const post = postOf({ status: 307, body: '' });
    const provider = await createNoRedirectGnoProviderFactory(post)(URL);

    expect(post).not.toHaveBeenCalled();
    await expect(provider.abciQuery({ path: '.app/simulate', data: new Uint8Array([1]), height: 0, prove: false })).rejects.toThrow('Bad status on response: 307');
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toBe(URL);
    expect(JSON.parse(post.mock.calls[0][1])).toMatchObject({ method: 'abci_query', params: { path: '.app/simulate' } });
    expect(post.mock.calls[0][2]).toBe(DEFAULT_GNO_RPC_TIMEOUT_MS);
  });
});
