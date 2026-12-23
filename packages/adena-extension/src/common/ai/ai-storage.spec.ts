import { aiLastChatStore } from './ai-last-chat';
import { getAiSettings, setAiLabsEnabled, setAiMode, watchAiSettings } from './ai-settings';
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

  it('is off by default and restores the last mode', async () => {
    expect(await getAiSettings()).toEqual({ labsEnabled: false, aiMode: false });
    await setAiLabsEnabled(true);
    await setAiMode(true);
    expect(await getAiSettings()).toEqual({ labsEnabled: true, aiMode: true });
  });

  it('leaves AI mode when the beta is turned off, and starts in the wallet when it is back on', async () => {
    await setAiLabsEnabled(true);
    await setAiMode(true);
    await setAiLabsEnabled(false);
    expect(await getAiSettings()).toEqual({ labsEnabled: false, aiMode: false });
    await setAiLabsEnabled(true);
    expect(await getAiSettings()).toEqual({ labsEnabled: true, aiMode: false });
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

  it('reports a lock but not an unlock', async () => {
    const listener = vi.fn();
    watchWalletLock(listener);
    await chrome.storage.session.set({ ENCRYPTED_PASSWORD: 'x' });
    expect(listener).not.toHaveBeenCalled();
    await chrome.storage.session.remove('ENCRYPTED_PASSWORD');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('removes everything on a wallet reset and nothing else', async () => {
    areas.session.set('ENCRYPTED_PASSWORD', 'x');
    areas.local.set('NETWORKS', 'kept');
    await setAiLabsEnabled(true);
    await setAiMode(true);
    await aiTokenStore.set('a', token);
    await aiLastChatStore.set('a', { threadId: 't', runId: 'r' });

    await clearAiStorage();

    expect(await getAiSettings()).toEqual({ labsEnabled: false, aiMode: false });
    expect(await aiTokenStore.get('a')).toBeNull();
    expect(await aiLastChatStore.get('a')).toBeNull();
    expect(areas.local.get('NETWORKS')).toBe('kept');
  });
});
