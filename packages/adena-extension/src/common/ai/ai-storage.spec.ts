import { aiLastChatStore } from './ai-last-chat';
import { addAiConsent, getAiSettings, setAiLabsEnabled, setAiMode, watchAiSettings } from './ai-settings';
import { aiTokenStore, clearAiTokens, watchWalletLock } from './ai-token-store';
import { clearAiStorage } from './clear-ai-storage';
import { installFakeChrome, removeFakeChrome } from './testing/fake-chrome';

const token = { accessToken: 'token', expiresAt: 1 };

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
    await aiTokenStore.set('a', token);
    expect(await aiTokenStore.get('a')).toBeNull();

    areas.session.set('ENCRYPTED_PASSWORD', 'x');
    await aiTokenStore.set('a', token);
    expect(await aiTokenStore.get('a')).toEqual(token);
    expect(areas.local.size).toBe(0);

    await clearAiTokens();
    expect(await aiTokenStore.get('a')).toBeNull();
    expect(areas.session.has('ENCRYPTED_PASSWORD')).toBe(true);
  });

  it('locks each token under its own Web Lock name', async () => {
    const request = vi.fn((_name: string, task: () => Promise<unknown>) => task());
    Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, value: { request } });
    await expect(aiTokenStore.exclusive('a', async () => 'done')).resolves.toBe('done');
    expect(request).toHaveBeenCalledExactlyOnceWith('ADENA_AI_TOKEN:a', expect.any(Function));
    delete (globalThis.navigator as unknown as { locks?: unknown }).locks;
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
    await aiTokenStore.set('a', token);
    await aiLastChatStore.setThread('a', 't');
    await aiLastChatStore.setRun('a', 't', 'r');

    await clearAiStorage();

    expect(await getAiSettings()).toEqual({ labsEnabled: true, aiMode: false, consents: [] });
    expect(areas.local.has('ADENA_AI_CONSENTS')).toBe(false);
    expect(await aiTokenStore.get('a')).toBeNull();
    expect(await aiLastChatStore.getThread('a')).toBeNull();
    expect(await aiLastChatStore.getRun('a', 't')).toBeNull();
    expect(areas.local.get('NETWORKS')).toBe('kept');
  });
});
