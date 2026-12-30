import { identityKey, StoredToken, TokenStore } from '@adena-wallet/ai-sdk';

import { OwnedTokenStore, withTokenOwners } from './ai-token-store';
import { withDataConsent, withOwnerConsent } from './consent-fetch';
import { installFakeChrome, removeFakeChrome } from './testing/fake-chrome';

const DATA = ['financialAndPaymentInfo', 'personalCommunications', 'locationInfo'];

describe('withDataConsent', () => {
  const response = new Response('ok');
  const send = vi.fn(async () => response);
  const request = (signal?: AbortSignal): Promise<Response> => withDataConsent(send)('https://ai.example', { signal });
  const stubPermissions = (getAll: () => Promise<unknown>): void => {
    vi.stubGlobal('browser', { permissions: { getAll } });
  };

  beforeEach(() => {
    send.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends where the browser has no such consent', async () => {
    await expect(request()).resolves.toBe(response);
  });

  it('sends while every data permission is granted', async () => {
    stubPermissions(async () => ({ data_collection: DATA }));
    await expect(request(new AbortController().signal)).resolves.toBe(response);
  });

  it('sends nothing once a data permission is removed', async () => {
    stubPermissions(async () => ({ data_collection: [] }));
    await expect(request()).rejects.toMatchObject({ kind: 'signed_out' });
    expect(send).not.toHaveBeenCalled();
  });

  it('sends nothing when the permissions cannot be read', async () => {
    stubPermissions(async () => {
      throw new Error('no');
    });
    await expect(request()).rejects.toThrow('no');
    expect(send).not.toHaveBeenCalled();
  });

  it('gives up as soon as the request is cancelled while the permissions are read', async () => {
    stubPermissions(() => new Promise(() => undefined));
    const controller = new AbortController();
    const sent = request(controller.signal);
    controller.abort();
    await expect(sent).rejects.toMatchObject({ name: 'AbortError' });
    expect(send).not.toHaveBeenCalled();
  });

  it('does not send a request that was cancelled before it', async () => {
    stubPermissions(async () => ({ data_collection: DATA }));
    const controller = new AbortController();
    controller.abort();
    await expect(request(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(send).not.toHaveBeenCalled();
  });
});

describe('withOwnerConsent', () => {
  const BASE = 'https://ai.example/v1';
  const response = new Response('ok');
  const send = vi.fn(async () => response);
  const onRefused = vi.fn(async () => undefined);
  let areas: ReturnType<typeof installFakeChrome>;
  let checks: Map<string, () => Promise<void>>;
  let tokens: OwnedTokenStore;
  const keyOf = (owner: string): string => identityKey({ chainId: 'onyx-1', owner, signer: owner });
  const tokenOf = (owner: string): StoredToken => ({ accessToken: `token-${owner}`, expiresAt: 1 });

  const request = (path: string, init: RequestInit): Promise<Response> =>
    withOwnerConsent(send, {
      ownerOfToken: tokens.ownerOfToken,
      takeProofCheck: signature => checks.get(signature),
      onRefused,
    })(BASE + path, init);
  const withToken = (token: string, signal?: AbortSignal): Promise<Response> =>
    request('/threads', { method: 'GET', headers: { Authorization: `Bearer ${token}` }, signal });
  const challenge = (signer: unknown, init: RequestInit = {}): Promise<Response> =>
    request('/auth/challenge', { method: 'POST', body: JSON.stringify({ signer, chain_id: 'onyx-1' }), ...init });
  const verify = (signature: string): Promise<Response> =>
    request('/auth/verify', { method: 'POST', body: JSON.stringify({ proof: { signature: { signature } } }) });

  beforeEach(async () => {
    send.mockClear();
    onRefused.mockClear();
    areas = installFakeChrome();
    areas.session.set('ENCRYPTED_PASSWORD', 'x');
    areas.local.set('ADENA_AI_CONSENTS', ['g1a', 'g1b']);
    checks = new Map();
    const stored = new Map([[keyOf('g1a'), tokenOf('g1a')]]);
    tokens = withTokenOwners({
      get: async key => stored.get(key) ?? null,
      // As when it refuses to keep the token.
      set: async () => undefined,
    } as Partial<TokenStore> as TokenStore);
    await tokens.get(keyOf('g1a'));
    await tokens.set(keyOf('g1b'), tokenOf('g1b'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    removeFakeChrome();
  });

  it('sends with a token that was read or stored, while its owner may use the AI', async () => {
    await expect(withToken('token-g1a')).resolves.toBe(response);
    await expect(withToken('token-g1b')).resolves.toBe(response);
    await expect(challenge('g1a')).resolves.toBe(response);
    expect(send).toHaveBeenCalledTimes(3);
    expect(onRefused).not.toHaveBeenCalled();
  });

  // Behind the back of the fake storage, as no event has come yet.
  it.each<[string, () => unknown]>([
    ['the AI is turned off', () => areas.local.set('ADENA_LABS_AI_ENABLED', false)],
    ['only its owner loses the consent', () => areas.local.set('ADENA_AI_CONSENTS', ['g1b'])],
    ['the wallet is locked', () => areas.session.delete('ENCRYPTED_PASSWORD')],
  ])('sends nothing of an account once %s', async (_name, change) => {
    change();
    await expect(withToken('token-g1a')).rejects.toMatchObject({ kind: 'signed_out' });
    await expect(challenge('g1a')).rejects.toMatchObject({ kind: 'signed_out' });
    expect(send).not.toHaveBeenCalled();
    expect(onRefused).toHaveBeenCalledTimes(2);
  });

  it('still sends for the owner that kept its consent', async () => {
    areas.local.set('ADENA_AI_CONSENTS', ['g1b']);
    await expect(withToken('token-g1b')).resolves.toBe(response);
    await expect(challenge('g1b')).resolves.toBe(response);
  });

  it('sends nothing when the wallet locks while the settings are read', async () => {
    const get = chrome.storage.local.get.bind(chrome.storage.local);
    vi.spyOn(chrome.storage.local, 'get').mockImplementation((async (keys: string[]) => {
      areas.session.delete('ENCRYPTED_PASSWORD');
      return get(keys);
    }) as never);
    await expect(withToken('token-g1a')).rejects.toMatchObject({ kind: 'signed_out' });
    expect(send).not.toHaveBeenCalled();
  });

  it.each<[string, () => Promise<Response>]>([
    ['a token no one knows', () => withToken('other')],
    ['a token forgotten with the lock', () => {
      tokens.forgetOwners();
      return withToken('token-g1a');
    }],
    ['a challenge without an address', () => challenge(undefined)],
    ['an address sent elsewhere', () => request('/threads', { method: 'POST', body: '{"signer":"g1a"}' })],
    ['a login proof the wallet did not sign', () => verify('other')],
    ['nothing to tell whose it is', () => request('/threads', { method: 'GET' })],
    ['a body that is no JSON', () => challenge('g1a', { body: 'signer' })],
  ])('sends nothing with %s', async (_name, ask) => {
    await expect(ask()).rejects.toMatchObject({ kind: 'signed_out' });
    expect(send).not.toHaveBeenCalled();
  });

  it('leaves a login proof to its own check', async () => {
    const check = vi.fn(async () => undefined);
    checks.set('s', check);
    await expect(verify('s')).resolves.toBe(response);
    expect(check).toHaveBeenCalledOnce();
    check.mockRejectedValue(new Error('no'));
    await expect(verify('s')).rejects.toThrow('no');
    expect(send).toHaveBeenCalledOnce();
  });

  it('sends nothing when the settings cannot be read', async () => {
    vi.spyOn(chrome.storage.local, 'get').mockRejectedValue(new Error('no'));
    await expect(withToken('token-g1a')).rejects.toThrow('no');
    expect(send).not.toHaveBeenCalled();
  });

  it('gives up as soon as the request is cancelled while the settings are read', async () => {
    vi.spyOn(chrome.storage.local, 'get').mockReturnValue(new Promise(() => undefined) as never);
    const controller = new AbortController();
    const sent = withToken('token-g1a', controller.signal);
    controller.abort();
    await expect(sent).rejects.toMatchObject({ name: 'AbortError' });
    expect(send).not.toHaveBeenCalled();
  });
});
