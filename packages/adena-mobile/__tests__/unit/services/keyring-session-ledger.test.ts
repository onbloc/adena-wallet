import { toBase64, toHex } from '@cosmjs/encoding';

import { deriveKeyPair } from '../../../src/crypto/key-pair';
import { KeyringRecord, KeyringType } from '../../../src/crypto/keyring';
import { mnemonicToSeed } from '../../../src/crypto/mnemonic';
import { KeyringSession } from '../../../src/services/keyring-session';
import { TEST_MNEMONIC } from '../../helpers/test-container';

const records = async (): Promise<KeyringRecord[]> => {
  const seed = await mnemonicToSeed(TEST_MNEMONIC);

  return [
    { id: 'hd', type: KeyringType.HD_WALLET, mnemonic: TEST_MNEMONIC, createdAt: 1 },
    { id: 'ledger', type: KeyringType.LEDGER, createdAt: 1, deviceId: 'nano', accounts: [{ hdIndex: 4, publicKey: toBase64(deriveKeyPair(seed, 4).publicKey) }] },
  ];
};

describe('KeyringSession with Ledger keyrings', () => {
  it('serves public keys for every keyring type', async () => {
    const session = new KeyringSession();
    const seed = await mnemonicToSeed(TEST_MNEMONIC);

    session.open(await records());
    expect(toHex(await session.getPublicKey('hd', 2))).toBe(toHex(deriveKeyPair(seed, 2).publicKey));
    expect(toHex(await session.getPublicKey('ledger', 4))).toBe(toHex(deriveKeyPair(seed, 4).publicKey));
  });

  it('finds the Ledger keyring listing a key and its device', async () => {
    const session = new KeyringSession();
    const [, ledger] = await records();

    session.open(await records());
    expect(session.findLedgerKeyringId((ledger as Extract<KeyringRecord, { type: 'LEDGER' }>).accounts[0].publicKey)).toBe('ledger');
    expect(session.findLedgerKeyringId('unknown')).toBeUndefined();
    expect(session.getLedgerDeviceId('ledger')).toBe('nano');
    expect(session.getLedgerDeviceId('hd')).toBeUndefined();
  });

  it('tells listeners about every close, and a failing listener does not block it', async () => {
    const session = new KeyringSession();
    const listener = jest.fn();

    session.onClose(() => {
      throw new Error('listener failed');
    });
    const stop = session.onClose(listener);

    session.open(await records());
    session.close();
    expect(session.isUnlocked()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    session.close();
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('throws while locked', async () => {
    const session = new KeyringSession();

    await expect(session.getPublicKey('ledger', 4)).rejects.toMatchObject({ code: 'WALLET_LOCKED' });
    expect(() => session.findLedgerKeyringId('x')).toThrow();
  });
});
