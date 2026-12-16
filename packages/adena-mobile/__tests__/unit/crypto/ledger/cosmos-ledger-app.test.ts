import { Secp256k1, sha256 } from '@cosmjs/crypto';
import { toHex } from '@cosmjs/encoding';
import { openTransportReplayer, RecordStore } from '@ledgerhq/hw-transport-mocker';
import { Buffer } from 'buffer';

import { deriveKeyPair } from '../../../../src/crypto/key-pair';
import {
  chunkSignPayload,
  derToCompactSignature,
  getAppInfo,
  getCosmosAppVersion,
  getPublicKey,
  isSupportedCosmosAppVersion,
  LedgerApduTransport,
  PAYLOAD_TYPE,
  payloadTypeOf,
  serializeHdPath,
  SIGN_CHUNK_SIZE,
  signAminoBytes,
} from '../../../../src/crypto/ledger/cosmos-ledger-app';
import { classifyLedgerError, LedgerError, LedgerErrorKind } from '../../../../src/crypto/ledger/ledger-errors';
import { mnemonicToSeed } from '../../../../src/crypto/mnemonic';
import { TEST_MNEMONIC } from '../../../helpers/test-container';

const PATH_0 = '2c000080' + '76000080' + '00000080' + '00000000' + '00000000';

const keyPairAt = async (index: number) => deriveKeyPair(await mnemonicToSeed(TEST_MNEMONIC), index);

// Answers every APDU with `payload` + 9000.
const answering = (payload: number[]): LedgerApduTransport => ({ send: async () => Buffer.from([...payload, 0x90, 0x00]) });

const replayer = async (lines: string): Promise<LedgerApduTransport> =>
  (await openTransportReplayer(RecordStore.fromString(lines))) as unknown as LedgerApduTransport;

describe('Cosmos Ledger app APDUs', () => {
  it('serializes m/44\'/118\'/0\'/0/{index} as little-endian uint32 values', () => {
    expect(toHex(serializeHdPath(0))).toBe(PATH_0);
    expect(toHex(serializeHdPath(3)).slice(-8)).toBe('03000000');
    expect(toHex(serializeHdPath(2 ** 31 - 1)).slice(-8)).toBe('ffffff7f');
  });

  it.each([-1, 1.5, 2 ** 31])('refuses the account index %p', (index) => {
    expect(() => serializeHdPath(index)).toThrow(LedgerError);
  });

  it('sends the path first, then the sign bytes in 250-byte chunks', () => {
    const message = new Uint8Array(600).map((_, index) => index % 256);
    const chunks = chunkSignPayload(1, message);

    expect(chunks.map(chunk => chunk.length)).toEqual([20, SIGN_CHUNK_SIZE, SIGN_CHUNK_SIZE, 100]);
    expect(Buffer.concat(chunks.slice(1)).equals(Buffer.from(message))).toBe(true);
    expect(chunks.map((_, position) => payloadTypeOf(position, chunks.length))).toEqual([PAYLOAD_TYPE.INIT, PAYLOAD_TYPE.ADD, PAYLOAD_TYPE.ADD, PAYLOAD_TYPE.LAST]);
    expect([0, 1].map(position => payloadTypeOf(position, 2))).toEqual([PAYLOAD_TYPE.INIT, PAYLOAD_TYPE.LAST]);
  });

  it('turns the device DER signature into the 64-byte r||s form', async () => {
    const { privateKey } = await keyPairAt(0);
    const signature = await Secp256k1.createSignature(sha256(new Uint8Array([1, 2, 3])), privateKey);

    expect(toHex(derToCompactSignature(signature.toDer()))).toBe(toHex(new Uint8Array([...signature.r(32), ...signature.s(32)])));
    expect(() => derToCompactSignature(new Uint8Array([0x30, 0x01, 0x00]))).toThrow(LedgerError);
  });

  it('reads the compressed public key without asking for approval (P1 0)', async () => {
    const { publicKey } = await keyPairAt(0);
    const transport = await replayer(`
      => 550400001b06636f736d6f73${PATH_0}
      <= ${toHex(publicKey)}${toHex(Buffer.from('cosmos1fake', 'ascii'))}9000
    `);

    expect(toHex(await getPublicKey(transport, 0))).toBe(toHex(publicKey));
  });

  it('signs amino sign bytes in INIT/LAST APDUs and returns r||s', async () => {
    const { privateKey } = await keyPairAt(0);
    const message = Buffer.from('{"account_number":"0","chain_id":"test","fee":{"amount":[],"gas":"0"},"memo":"","msgs":[],"sequence":"0"}', 'utf8');
    const signature = await Secp256k1.createSignature(sha256(message), privateKey);
    const transport = await replayer(`
      => 5502000014${PATH_0}
      <= 9000
      => 55020200${message.length.toString(16).padStart(2, '0')}${toHex(message)}
      <= ${toHex(signature.toDer())}9000
    `);

    expect(toHex(await signAminoBytes(transport, 0, message))).toBe(toHex(new Uint8Array([...signature.r(32), ...signature.s(32)])));
  });

  it('reads the open app name and version', async () => {
    const name = Buffer.from('Cosmos', 'ascii');
    const version = Buffer.from('2.35.0', 'ascii');

    await expect(getAppInfo(answering([1, name.length, ...name, version.length, ...version, 1, 0]))).resolves.toEqual({ name: 'Cosmos', version: '2.35.0' });
    await expect(getAppInfo(answering([2, 0]))).rejects.toBeInstanceOf(LedgerError);
  });

  it.each([
    ['1-byte fields', [0, 2, 35, 0, 0], { testMode: false, major: 2, minor: 35, patch: 0 }],
    ['2-byte fields', [1, 0, 2, 0, 35, 0, 1, 0], { testMode: true, major: 2, minor: 35, patch: 1 }],
    ['4-byte fields', [0, 0, 0, 0, 1, 0, 0, 0, 5, 0, 0, 0, 3, 0], { testMode: false, major: 1, minor: 5, patch: 3 }],
  ])('parses a version with %s', async (_label, payload, expected) => {
    await expect(getCosmosAppVersion(answering(payload))).resolves.toEqual(expected);
  });

  // 1.x apps take another sign and address APDU format.
  it('requires Cosmos app 2.0.0 or later', () => {
    const version = (major: number, minor: number, patch: number) => ({ testMode: false, major, minor, patch });

    expect(isSupportedCosmosAppVersion(version(2, 0, 0))).toBe(true);
    expect(isSupportedCosmosAppVersion(version(2, 35, 0))).toBe(true);
    expect(isSupportedCosmosAppVersion(version(3, 0, 0))).toBe(true);
    expect(isSupportedCosmosAppVersion(version(1, 5, 3))).toBe(false);
    expect(isSupportedCosmosAppVersion(version(1, 99, 99))).toBe(false);
  });

  it('surfaces device status words as classified Ledger errors', async () => {
    const rejecting: LedgerApduTransport = {
      send: async () => {
        throw Object.assign(new Error('Ledger device: Condition of use not satisfied (0x6985)'), { name: 'TransportStatusError', statusCode: 0x6985 });
      },
    };
    const error = await signAminoBytes(rejecting, 0, new Uint8Array([1])).catch((caught: unknown) => classifyLedgerError(caught));

    expect(error).toMatchObject({ kind: LedgerErrorKind.USER_REJECTED, code: 'USER_REJECTED' });
  });
});
