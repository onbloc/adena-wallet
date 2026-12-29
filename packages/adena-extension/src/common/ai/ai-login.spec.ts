import { ChromeLocalStorage } from '@common/storage/chrome-local-storage';
import { StorageManager } from '@common/storage/storage-manager';
import { ChainRepository } from '@repositories/common';
import { WalletRepository } from '@repositories/wallet';
import { ChainService } from '@services/resource';
import { WalletService } from '@services/wallet';

import { mayLogin, readSelection, SelectedWallet } from './ai-login';
import { addAiConsent } from './ai-settings';
import { installFakeChrome, removeFakeChrome } from './testing/fake-chrome';

const identity = { chainId: 'onyx-1', owner: 'g1a', signer: 'g1a' };

describe('AI sign-in check', () => {
  let areas: ReturnType<typeof installFakeChrome>;

  beforeEach(() => {
    areas = installFakeChrome();
    areas.session.set('ENCRYPTED_PASSWORD', 'x');
  });

  afterEach(removeFakeChrome);

  /** The services of one window, which holds a copy of what it wrote. */
  const openWindow = async (whileCatalogLoads?: () => void): Promise<SelectedWallet & { chainService: ChainService }> => {
    const storage = new StorageManager(new ChromeLocalStorage());
    await storage.setByObject('NETWORKS', [
      { id: 'onyx', chainId: 'onyx-1', default: false },
      { id: 'other', chainId: 'staging', default: false },
    ]);
    await storage.set('CURRENT_NETWORK_ID', 'onyx');
    await storage.set('CURRENT_ACCOUNT_ID', 'a');
    const network = {
      get: async (): Promise<{ data: unknown[] }> => {
        whileCatalogLoads?.();
        return { data: [] };
      },
    };
    return {
      walletService: new WalletService(new WalletRepository(storage, storage)),
      chainService: new ChainService(new ChainRepository(storage, network as never)),
    };
  };

  /** A write of another window, before this one hears of it. */
  const writeElsewhere = (values: Record<string, string>): void => {
    const stored = JSON.parse(areas.local.get('ADENA_DATA') as string);
    areas.local.set('ADENA_DATA', JSON.stringify({ ...stored, data: { ...stored.data, ...values } }));
  };

  it('lets the selected account of the current network sign in', async () => {
    await addAiConsent('g1a');
    await expect(mayLogin(identity, 'a', await openWindow())).resolves.toBe(true);
  });

  it.each([
    ['account', { CURRENT_ACCOUNT_ID: 'b' }],
    ['network', { CURRENT_NETWORK_ID: 'other' }],
  ])('reads the %s another window has stored', async (_name, values) => {
    await addAiConsent('g1a');
    const window = await openWindow();
    writeElsewhere(values);
    await expect(mayLogin(identity, 'a', window)).resolves.toBe(false);
  });

  it('reads the account another window stores while the network list loads', async () => {
    await addAiConsent('g1a');
    let switched = false;
    const window = await openWindow(() => {
      if (switched) writeElsewhere({ CURRENT_ACCOUNT_ID: 'b' });
    });
    switched = true;
    await expect(mayLogin(identity, 'a', window)).resolves.toBe(false);
  });

  it('reads the account and the network from one stored copy', async () => {
    await addAiConsent('g1a');
    const window = await openWindow();
    let reads = 0;
    const get = chrome.storage.local.get.bind(chrome.storage.local);
    vi.spyOn(chrome.storage.local, 'get').mockImplementation((async (keys: string) => {
      if (keys === 'ADENA_DATA') reads++;
      return get(keys);
    }) as never);
    await readSelection(window);
    expect(reads).toBe(1);
  });

  it('lets nobody sign in for a selected network it cannot find', async () => {
    await addAiConsent('g1a');
    const window = await openWindow();
    writeElsewhere({ CURRENT_NETWORK_ID: 'gone' });
    await expect(mayLogin(identity, 'a', window)).resolves.toBe(false);
  });
});
