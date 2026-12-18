import { fromBase64, toBase64, toHex } from '@cosmjs/encoding';

import { isAppError } from '../../../src/core/errors';
import { deriveKeyPair } from '../../../src/crypto/key-pair';
import {
  hasCachedSeed,
  HDKeyring,
  isValidLedgerAccounts,
  keyringFromRecord,
  KeyringRecord,
  KeyringType,
  LedgerKeyring,
  PrivateKeyKeyring,
  withCachedSeed,
} from '../../../src/crypto/keyring';
import { mnemonicToSeed } from '../../../src/crypto/mnemonic';
import { TEST_MNEMONIC } from '../../helpers/test-container';

const PRIVATE_KEY = '01'.repeat(32);

const ledgerAccounts = async (indexes: number[]) => {
  const seed = await mnemonicToSeed(TEST_MNEMONIC);

  return indexes.map(hdIndex => ({ hdIndex, publicKey: toBase64(deriveKeyPair(seed, hdIndex).publicKey) }));
};

describe('keyringFromRecord for Ledger records', () => {
  it('builds a LedgerKeyring that serves only the stored public keys', async () => {
    const accounts = await ledgerAccounts([0, 3]);
    const keyring = keyringFromRecord({ id: 'l', type: KeyringType.LEDGER, createdAt: 1, accounts, deviceId: 'nano', deviceName: 'Nano X' });

    expect(keyring).toBeInstanceOf(LedgerKeyring);
    expect(keyring.type).toBe(KeyringType.LEDGER);
    expect((keyring as LedgerKeyring).deviceId).toBe('nano');
    expect(toBase64(await keyring.getPublicKey(3))).toBe(accounts[1].publicKey);
    expect((keyring as LedgerKeyring).hasPublicKey(accounts[0].publicKey)).toBe(true);
    expect(isAppError(await keyring.getPublicKey(1).catch(error => error), 'INVALID_REQUEST')).toBe(true);
  });

  it('never hands out a private key', async () => {
    const keyring = keyringFromRecord({ id: 'l', type: KeyringType.LEDGER, createdAt: 1, accounts: await ledgerAccounts([0]) });

    expect(isAppError(await keyring.deriveKeyPair(0).catch(error => error), 'INVALID_REQUEST')).toBe(true);
  });

  it('still builds HD and private-key keyrings, whose public key matches the derived one', async () => {
    const hd = keyringFromRecord({ id: 'a', type: KeyringType.HD_WALLET, mnemonic: TEST_MNEMONIC, createdAt: 1 });
    const pk = keyringFromRecord({ id: 'b', type: KeyringType.PRIVATE_KEY, privateKey: PRIVATE_KEY, createdAt: 1 });

    expect(hd).toBeInstanceOf(HDKeyring);
    expect(pk).toBeInstanceOf(PrivateKeyKeyring);
    expect(toHex(await hd.getPublicKey(2))).toBe(toHex((await hd.deriveKeyPair(2)).publicKey));
    expect(toHex(await pk.getPublicKey(0))).toBe(toHex((await pk.deriveKeyPair(0)).publicKey));
  });

  // An unknown type used to be read as a private key.
  it('rejects an unknown keyring type instead of reading it as a private key', () => {
    const record = { id: 'x', type: 'MULTISIG', privateKey: PRIVATE_KEY, createdAt: 1 } as unknown as KeyringRecord;

    expect(() => keyringFromRecord(record)).toThrow('Unsupported keyring type MULTISIG');
  });

  it('needs no seed for a Ledger record', async () => {
    const record: KeyringRecord = { id: 'l', type: KeyringType.LEDGER, createdAt: 1, accounts: await ledgerAccounts([0]) };

    expect(hasCachedSeed(record)).toBe(true);
    await expect(withCachedSeed(record)).resolves.toBe(record);
  });
});

describe('isValidLedgerAccounts', () => {
  it('accepts distinct indexes with compressed keys', async () => {
    expect(isValidLedgerAccounts(await ledgerAccounts([0, 1, 7]))).toBe(true);
  });

  it('rejects empty, duplicate, out-of-range or malformed entries', async () => {
    const [first, second] = await ledgerAccounts([0, 1]);
    const uncompressed = toBase64(new Uint8Array(65).fill(4));
    const badPrefix = toBase64(Uint8Array.from([5, ...fromBase64(first.publicKey).slice(1)]));

    expect(isValidLedgerAccounts([])).toBe(false);
    expect(isValidLedgerAccounts(undefined)).toBe(false);
    expect(isValidLedgerAccounts([first, { ...second, hdIndex: 0 }])).toBe(false);
    expect(isValidLedgerAccounts([first, { ...second, publicKey: first.publicKey }])).toBe(false);
    expect(isValidLedgerAccounts([{ ...first, hdIndex: -1 }])).toBe(false);
    expect(isValidLedgerAccounts([{ ...first, hdIndex: 2 ** 31 }])).toBe(false);
    expect(isValidLedgerAccounts([{ ...first, publicKey: uncompressed }])).toBe(false);
    expect(isValidLedgerAccounts([{ ...first, publicKey: badPrefix }])).toBe(false);
    expect(isValidLedgerAccounts([{ ...first, publicKey: 'not base64!' }])).toBe(false);
  });
});
