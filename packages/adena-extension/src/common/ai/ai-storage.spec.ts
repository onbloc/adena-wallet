import { identityKey } from '@adena-wallet/ai-sdk';

import { aiLastChatStore } from './ai-last-chat';
import { addAiConsent, getAiSettings, setAiLabsEnabled, setAiMode, watchAiSettings } from './ai-settings';
import { aiTokenStore, clearAiTokens, watchWalletLock } from './ai-token-store';
import { clearAiStorage } from './clear-ai-storage';
import { installFakeChrome, removeFakeChrome } from './testing/fake-chrome';

const token = { accessToken: 'token', expiresAt: 1 };
const keyOf = (owner: string): string => identityKey({ chainId: 'onyx-1', owner, signer: owner });

describe('AI beta storage', () => {
  let areas: ReturnType<typeof installFakeChrome>;

  beforeEach(() => {
    areas = installFakeChrome();
  });

  afterEach(removeFakeChrome);

  it('is on by default, in the wallet without a consent, and restores the last mode', async () => {
    expect(await getAiSettings()).toEqual({ labsEnabled: true, aiMode: false, consents: [] });
    await setAiMode(true);
    expect(await getAiSettings()).toEqual({ labsEnabled: true, aiMode: true, consents: [] });
  });

  it('stays off once it was turned off', async () => {
    await setAiLabsEnabled(false);
    await setAiMode(true);
    expect(await getAiSettings()).toEqual({ labsEnabled: false, aiMode: false, consents: [] });
  });

  it('keeps consent per address until the beta is turned off', async () => {
    await setAiLabsEnabled(false);
    await addAiConsent('g1a');
    expect((await getAiSettings()).consents).toEqual([]);
    await setAiLabsEnabled(true);
    await addAiConsent('g1a');
    await addAiConsent('g1b');
    await addAiConsent('g1a');
    expect((await getAiSettings()).consents).toEqual(['g1a', 'g1b']);
    await setAiLabsEnabled(false);
    await setAiLabsEnabled(true);
    expect((await getAiSettings()).consents).toEqual([]);
  });

  it('leaves AI mode when the beta is turned off, and starts in the wallet when it is back on', async () => {
    await setAiLabsEnabled(true);
    await setAiMode(true);
    await setAiLabsEnabled(false);
    expect(await getAiSettings()).toEqual({ labsEnabled: false, aiMode: false, consents: [] });
    await setAiLabsEnabled(true);
    expect(await getAiSettings()).toEqual({ labsEnabled: true, aiMode: false, consents: [] });
  });

  it('tells other windows about a change until they stop watching', async () => {
    const listener = vi.fn();
    const unwatch = watchAiSettings(listener);
    await setAiMode(true);
    expect(listener).toHaveBeenCalledTimes(1);
    unwatch();
    await setAiMode(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('keeps tokens in session storage and only while the wallet is unlocked', async () => {
    const key = keyOf('g1a');
    await addAiConsent('g1a');
    await aiTokenStore.set(key, token);
    expect(await aiTokenStore.get(key)).toBeNull();

    areas.session.set('ENCRYPTED_PASSWORD', 'x');
    await aiTokenStore.set(key, token);
    expect(await aiTokenStore.get(key)).toEqual(token);
    expect(areas.local.size).toBe(1);

    await clearAiTokens();
    expect(await aiTokenStore.get(key)).toBeNull();
    expect(areas.session.has('ENCRYPTED_PASSWORD')).toBe(true);
  });

  it.each([
    ['the AI is off', (): Promise<void> => setAiLabsEnabled(false)],
    ['its account has not agreed', async (): Promise<void> => undefined],
  ])('stores no token while %s', async (_name, arrange) => {
    areas.session.set('ENCRYPTED_PASSWORD', 'x');
    await addAiConsent('g1b');
    await arrange();
    await aiTokenStore.set(keyOf('g1a'), token);
    expect(await aiTokenStore.get(keyOf('g1a'))).toBeNull();
  });

  // What another page does between the check and the write, before this one hears of it.
  it.each([
    ['locks the wallet', (): void => void areas.session.delete('ENCRYPTED_PASSWORD')],
    ['turns the AI off', (): void => void areas.local.set('ADENA_LABS_AI_ENABLED', false)],
    ['turns the AI off and on again', (): void => void areas.local.set('ADENA_AI_CONSENTS', [])],
  ])('leaves no token when another page %s right before the write', async (_name, change) => {
    areas.session.set('ENCRYPTED_PASSWORD', 'x');
    await addAiConsent('g1a');
    const set = chrome.storage.session.set.bind(chrome.storage.session);
    vi.spyOn(chrome.storage.session, 'set').mockImplementation(async (values) => {
      change();
      await clearAiTokens();
      await set(values);
    });

    await aiTokenStore.set(keyOf('g1a'), token);

    expect(await aiTokenStore.get(keyOf('g1a'))).toBeNull();
  });

  it('locks each token under its own Web Lock name', async () => {
    const request = vi.fn((_name: string, task: () => Promise<unknown>) => task());
    Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, value: { request } });
    await expect(aiTokenStore.exclusive('a', async () => 'done')).resolves.toBe('done');
    expect(request).toHaveBeenCalledExactlyOnceWith('ADENA_AI_TOKEN:a', expect.any(Function));
    delete (globalThis.navigator as unknown as { locks?: unknown }).locks;
  });

  it('drops the run of a chat only while it is the one that is stored', async () => {
    await aiLastChatStore.setRun('a', 't', 'r2');
    await aiLastChatStore.clearRun('a', 't', 'r1');
    expect(await aiLastChatStore.getRun('a', 't')).toBe('r2');
    await aiLastChatStore.clearRun('a', 't', 'r2');
    expect(await aiLastChatStore.getRun('a', 't')).toBeNull();
  });

  it('keeps a run that another window stores while the one before it is dropped', async () => {
    const held = new Map<string, Promise<unknown>>();
    const request = (name: string, task: () => Promise<unknown>): Promise<unknown> => {
      const result = (held.get(name) ?? Promise.resolve()).then(task);
      held.set(name, result);
      return result;
    };
    Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, value: { request } });
    try {
      await aiLastChatStore.setRun('a', 't', 'r1');
      const get = chrome.storage.local.get.bind(chrome.storage.local) as (name: string) => Promise<object>;
      let storing: Promise<void> | undefined;
      vi.spyOn(chrome.storage.local, 'get').mockImplementationOnce(async (name: unknown) => {
        const values = await get(name as string);
        // Between the read and the removal.
        storing = aiLastChatStore.setRun('a', 't', 'r2');
        await new Promise(resolve => setTimeout(resolve, 0));
        return values;
      });
      await aiLastChatStore.clearRun('a', 't', 'r1');
      await storing;
      expect(await aiLastChatStore.getRun('a', 't')).toBe('r2');
    }
    finally {
      delete (globalThis.navigator as unknown as { locks?: unknown }).locks;
    }
  });

  it('reports an unlock and a lock', async () => {
    const listener = vi.fn();
    watchWalletLock(listener);
    await chrome.storage.session.set({ ENCRYPTED_PASSWORD: 'x' });
    await chrome.storage.session.remove('ENCRYPTED_PASSWORD');
    expect(listener.mock.calls).toEqual([[false], [true]]);
  });

  it('fails a reset the background could not finish', async () => {
    areas.session.set('ADENA_AI_TAB_HANDOFF:draft', { text: 'a draft', at: Date.now() });
    vi.spyOn(chrome.runtime, 'sendMessage').mockResolvedValue({ cleared: false } as never);

    await expect(clearAiStorage()).rejects.toThrow();

    expect(areas.session.size).toBe(0);
  });

  it.each([true, false])('removes everything on a wallet reset and nothing else, with the beta %s', async (enabled) => {
    areas.session.set('ENCRYPTED_PASSWORD', 'x');
    areas.local.set('NETWORKS', 'kept');
    await setAiLabsEnabled(enabled);
    await setAiMode(true);
    await addAiConsent('g1a');
    await aiTokenStore.set(keyOf('g1a'), token);
    await aiLastChatStore.setThread('a', 't');
    await aiLastChatStore.setRun('a', 't', 'r');

    await clearAiStorage();

    expect(await getAiSettings()).toEqual({ labsEnabled: true, aiMode: false, consents: [] });
    expect(areas.local.has('ADENA_AI_CONSENTS')).toBe(false);
    expect(await aiTokenStore.get(keyOf('g1a'))).toBeNull();
    expect(await aiLastChatStore.getThread('a')).toBeNull();
    expect(await aiLastChatStore.getRun('a', 't')).toBeNull();
    expect(areas.local.get('NETWORKS')).toBe('kept');
  });
});
