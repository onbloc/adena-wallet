// @vitest-environment node
import { installFakeChrome, removeFakeChrome } from '@common/ai/testing/fake-chrome';
import { WALLET_RESET_LOCK } from '@common/constants/storage.constant';
import { ChromeLocalStorage } from '@common/storage/chrome-local-storage';
import { ChromeSessionStorage } from '@common/storage/chrome-session-storage';
import { StorageManager } from '@common/storage/storage-manager';
import { withPasswordLock } from '@common/utils/password-lock';
import { runExclusive } from '@common/utils/web-lock';
import { WalletRepository } from '@repositories/wallet';
import { AdenaWallet } from 'adena-module';

import { WalletService } from './wallet';

vi.mock('@common/utils/crypto-utils', () => ({
  encryptPassword: async (password: string): Promise<object> => ({
    encryptedKey: 'iv',
    encryptedPassword: Buffer.from(password).toString('base64'),
  }),
  decryptPassword: async (_iv: string, encrypted: string): Promise<string> =>
    Buffer.from(encrypted, 'base64').toString(),
  clearInMemoryKey: async (): Promise<void> => undefined,
}));

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const PASSWORD = 'Password-1';
const MNEMONIC
  = 'source bonus chronic canvas draft south burst lottery vacant surface solve popular case indicate oppose farm nothing bullet exhibit title speed wink action roast';

/** One holder per lock name, in request order, shared by every window of a test. */
const installLocks = (): void => {
  const tails = new Map<string, Promise<unknown>>();
  Object.defineProperty(globalThis.navigator, 'locks', {
    configurable: true,
    value: {
      request: (name: string, task: () => Promise<unknown>) => {
        const run = (tails.get(name) ?? Promise.resolve()).then(task);
        tails.set(name, run.catch(() => undefined));
        return run;
      },
    },
  });
};

let local: Map<string, unknown>;

const openWindow = (): WalletService =>
  new WalletService(new WalletRepository(
    new StorageManager(new ChromeLocalStorage()),
    new StorageManager(new ChromeSessionStorage()),
  ));

beforeEach(async () => {
  ({ local } = installFakeChrome());
  installLocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await openWindow().saveNewWallet(await AdenaWallet.createByMnemonic(MNEMONIC), PASSWORD);
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis.navigator as unknown as { locks?: unknown }).locks;
  removeFakeChrome();
});

describe('a reset during a save', () => {
  it('does not bring back a wallet that another window reset during the save', async () => {
    const saving = openWindow();
    await saving.loadWallet();
    const { serialize } = AdenaWallet.prototype;
    let reset: Promise<boolean> | undefined;
    // The other window resets after the vault is sealed and before it is written.
    vi.spyOn(AdenaWallet.prototype, 'serialize').mockImplementationOnce(async function (
      this: AdenaWallet,
      password: string,
      salt: Uint8Array,
    ) {
      const sealed = await serialize.call(this, password, salt);
      // As useClear does it: under the reset lock, then the password lock.
      const other = openWindow();
      reset = runExclusive(WALLET_RESET_LOCK, () => withPasswordLock(() => other.clear()));
      // A reset that waits for this save cannot finish here.
      await Promise.race([reset, new Promise(resolve => setTimeout(resolve, 100))]);
      return sealed;
    });

    await saving.mutateWallet(() => ({})).catch(() => undefined);
    await reset;

    expect(await openWindow().existsWallet()).toBe(false);
    expect(String(local.get('ADENA_DATA'))).not.toContain('ciphertext');
  });
});
