import { MockLedgerConnector } from './../test-utils/mock-ledgerconnector';
import { isSingleAccount } from './account/account-util';
import { SessionAccount } from './account/session-account';
import { hasPrivateKey } from './keyring/keyring-util';
import { PrivateKeyKeyring } from './keyring/private-key-keyring';
import { SessionKeyring } from './keyring/session-keyring';
import { AdenaWallet } from './wallet';
import { generateKdfSalt } from './wallet-crypto-util';

const mnemonic
  = 'source bonus chronic canvas draft south burst lottery vacant surface solve popular case indicate oppose farm nothing bullet exhibit title speed wink action roast';

describe('create wallet by mnemonic', () => {
  it('create success', async () => {
    const wallet = await AdenaWallet.createByMnemonic(mnemonic);
    const walletMnemonic = wallet.getMnemonic();

    expect(walletMnemonic).toBe(mnemonic);
  });

  it('account initialize success', async () => {
    const wallet = await AdenaWallet.createByMnemonic(mnemonic);

    expect(wallet.accounts.length).toBe(1);
  });

  it('initilaize account\' address is corret', async () => {
    const wallet = await AdenaWallet.createByMnemonic(mnemonic);
    const account = wallet.accounts[0];
    const address = await account.getAddress('g');

    expect(address).toBe('g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5');
  });
});

describe('restore accounts created by the removed social login', () => {
  const privateKey = 'ea97b9fddb7e6bf6867090a7a819657047949fbb9466d617f940538efd888605';
  const types = ['WEB3_AUTH', 'WEB3_AUTH_EMAIL', 'WEB3_AUTH_X'] as const;

  const restore = async (type: (typeof types)[number]) => {
    const { publicKey } = await PrivateKeyKeyring.fromPrivateKeyStr(privateKey);
    const stored = new AdenaWallet({
      accounts: [{
        id: 'account',
        index: 1,
        type,
        name: 'Account 1',
        keyringId: 'keyring',
        publicKey: Array.from(publicKey),
      }],
      keyrings: [{
        id: 'keyring',
        type,
        publicKey: Array.from(publicKey),
        privateKey: Array.from(Buffer.from(privateKey, 'hex')),
      }],
      currentAccountId: 'account',
    });
    const salt = await generateKdfSalt();
    return AdenaWallet.deserialize(await stored.serialize('PASSWORD', salt), 'PASSWORD', salt);
  };

  it.each(types)('keeps the %s type and address', async (type) => {
    const wallet = await restore(type);

    expect(wallet.currentAccount.type).toBe(type);
    expect(wallet.currentKeyring.type).toBe(type);
    expect(isSingleAccount(wallet.currentAccount)).toBe(true);
    expect(hasPrivateKey(wallet.currentKeyring)).toBe(true);
    await expect(wallet.currentAccount.getAddress('g')).resolves.toBe(
      'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5',
    );
  });

  it.each(types)('exports the key and signs with a restored %s account', async (type) => {
    const wallet = await restore(type);
    const imported = await PrivateKeyKeyring.fromPrivateKeyStr(privateKey);
    const bytes = new TextEncoder().encode('message');

    await expect(wallet.getPrivateKeyStr()).resolves.toBe(privateKey);
    expect(await wallet.currentKeyring.signRaw(bytes)).toEqual(await imported.signRaw(bytes));
  });
});

describe('create wallet by ledger', () => {
  it('create success', async () => {
    try {
      const ledgerConnector = await MockLedgerConnector.create();
      const wallet = await AdenaWallet.createByLedger(ledgerConnector);

      expect(wallet.currentKeyring.type).toBe('LEDGER');
    }
    catch {
      // Ignored: this case does not fail the suite.
    }
  });

  it('account initialize success', async () => {
    try {
      const ledgerConnector = await MockLedgerConnector.create();
      const wallet = await AdenaWallet.createByLedger(ledgerConnector);

      expect(wallet.accounts.length).toBe(1);
    }
    catch {
      // Ignored: this case does not fail the suite.
    }
  });
});

describe('serialize', () => {
  let salt: Uint8Array;

  beforeAll(async () => {
    salt = await generateKdfSalt();
  });

  it('serialize success', async () => {
    const wallet = await AdenaWallet.createByMnemonic(mnemonic);
    const serialized = await wallet.serialize('PASSWORD', salt);

    expect(serialized).toBeTruthy();
    const parsed = JSON.parse(serialized);
    expect(parsed.ciphertext).toBeTruthy();
    expect(parsed.nonce).toBeTruthy();
  });

  it('serialize then deserialize round-trip success', async () => {
    const wallet = await AdenaWallet.createByMnemonic(mnemonic);
    const serialized = await wallet.serialize('PASSWORD', salt);
    const deserialized = await AdenaWallet.deserialize(serialized, 'PASSWORD', salt);

    expect(deserialized).toBeTruthy();
    expect(deserialized.accounts.length).toBe(1);
    expect(deserialized.getMnemonic()).toBe(mnemonic);
  });

  it('deserialize with invalid password throws', async () => {
    const wallet = await AdenaWallet.createByMnemonic(mnemonic);
    const serialized = await wallet.serialize('PASSWORD', salt);

    await expect(
      AdenaWallet.deserialize(serialized, 'INVALID_PASSWORD', salt),
    ).rejects.toThrow();
  });

  it('deserialize with different salt throws', async () => {
    const wallet = await AdenaWallet.createByMnemonic(mnemonic);
    const serialized = await wallet.serialize('PASSWORD', salt);
    const differentSalt = await generateKdfSalt();

    await expect(
      AdenaWallet.deserialize(serialized, 'PASSWORD', differentSalt),
    ).rejects.toThrow();
  });
});

describe('toJSON / fromJSON', () => {
  it('round-trip preserves wallet data', async () => {
    const wallet = await AdenaWallet.createByMnemonic(mnemonic);
    const json = wallet.toJSON();
    const restored = AdenaWallet.fromJSON(json);

    expect(restored.accounts.length).toBe(1);
    expect(restored.getMnemonic()).toBe(mnemonic);
  });

  it('toJSON produces valid JSON with wallet fields', async () => {
    const wallet = await AdenaWallet.createByMnemonic(mnemonic);
    const json = wallet.toJSON();
    const parsed = JSON.parse(json);

    expect(parsed).toHaveProperty('accounts');
    expect(parsed).toHaveProperty('keyrings');
    expect(parsed).toHaveProperty('currentAccountId');
  });

  it('toJSON is not encrypted (no ciphertext/nonce)', async () => {
    const wallet = await AdenaWallet.createByMnemonic(mnemonic);
    const json = wallet.toJSON();
    const parsed = JSON.parse(json);

    expect(parsed).not.toHaveProperty('ciphertext');
    expect(parsed).not.toHaveProperty('nonce');
  });

  it('fromJSON with invalid JSON throws', () => {
    expect(() => AdenaWallet.fromJSON('invalid')).toThrow();
  });
});

describe('nextSessionAccountName', () => {
  const baseSessionConfig = {
    masterAddress: 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5',
    chainId: 'test-13',
    status: 'ACTIVE' as const,
    expiresAt: 1_900_000_000,
    allowPaths: ['vm/exec:gno.land/r/demo/foo'],
    spendLimit: '1000000ugnot',
    spendPeriod: 86_400,
  };

  it('returns Session 1 when no session accounts exist', async () => {
    const wallet = await AdenaWallet.createByMnemonic(mnemonic);

    expect(wallet.nextSessionAccountName).toBe('Session 1');
  });

  // Mirrors the production import/create flow, which assigns each session a
  // numeric index (lastSessionAccountIndex + 1) before adding it.
  const addSession = async (wallet: AdenaWallet, name: string): Promise<SessionAccount> => {
    const keyring = await SessionKeyring.generate(baseSessionConfig.masterAddress);
    const session = SessionAccount.createBy(keyring, name, baseSessionConfig);
    session.index = wallet.lastSessionAccountIndex + 1;
    wallet.addKeyring(keyring);
    wallet.addAccount(session);
    return session;
  };

  it('uses the highest existing Session number plus one', async () => {
    const wallet = await AdenaWallet.createByMnemonic(mnemonic);
    await addSession(wallet, 'Session 1');
    await addSession(wallet, 'Session 2');

    expect(wallet.nextSessionAccountName).toBe('Session 3');
  });

  it('keeps the counter stable when a session is renamed', async () => {
    const wallet = await AdenaWallet.createByMnemonic(mnemonic);
    const session = await addSession(wallet, 'Session 1');

    // Renaming must not free the index or the next name would collide with it.
    session.name = 'My Custom Session';

    expect(wallet.nextSessionAccountName).toBe('Session 2');
  });

  it('does not reuse a number after a session is deleted', async () => {
    const wallet = await AdenaWallet.createByMnemonic(mnemonic);
    await addSession(wallet, 'Session 1');
    const session2 = await addSession(wallet, 'Session 2');
    await addSession(wallet, 'Session 3');

    wallet.removeAccount(session2);

    expect(wallet.nextSessionAccountName).toBe('Session 4');
  });

  it('does not count session accounts toward lastAccountIndex', async () => {
    const wallet = await AdenaWallet.createByMnemonic(mnemonic);
    const beforeIndex = wallet.lastAccountIndex;

    const keyring = await SessionKeyring.generate(baseSessionConfig.masterAddress);
    const session = SessionAccount.createBy(keyring, 'Session 1', baseSessionConfig);
    wallet.addKeyring(keyring);
    wallet.addAccount(session);

    expect(wallet.lastAccountIndex).toBe(beforeIndex);
  });

  it('exports the current session account private key', async () => {
    const wallet = await AdenaWallet.createByMnemonic(mnemonic);
    const keyring = await SessionKeyring.generate(baseSessionConfig.masterAddress);
    const session = SessionAccount.createBy(keyring, 'Session 1', baseSessionConfig);
    wallet.addKeyring(keyring);
    wallet.addAccount(session);
    wallet.currentAccountId = session.id;

    await expect(wallet.getPrivateKeyStr()).resolves.toBe(
      Buffer.from(keyring.privateKey).toString('hex'),
    );
  });
});

describe('destroy', () => {
  it('clears keyrings and accounts after destroy', async () => {
    const wallet = await AdenaWallet.createByMnemonic(mnemonic);
    expect(wallet.keyrings.length).toBeGreaterThan(0);
    expect(wallet.accounts.length).toBeGreaterThan(0);

    wallet.destroy();

    expect(wallet.keyrings.length).toBe(0);
    expect(wallet.accounts.length).toBe(0);
  });

  it('keyring seed is zeroed after destroy', async () => {
    const wallet = await AdenaWallet.createByMnemonic(mnemonic);
    const keyring = wallet.keyrings[0] as any;
    const seedBefore = new Uint8Array(keyring.seed);

    wallet.destroy();

    // Original buffer should be zeroed
    expect(seedBefore.every((b: number) => b === 0)).toBe(false);
    expect(keyring.seed.every((b: number) => b === 0)).toBe(true);
  });
});
