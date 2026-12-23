import { Secp256k1Signature } from '@cosmjs/crypto';
import { Buffer } from 'buffer';

import { DEFAULT_COIN_TYPE, isHdIndex } from '../key-pair';
import { LedgerError, LedgerErrorKind } from './ledger-errors';

// APDUs of the Ledger Cosmos app, as sent by @zondax/ledger-cosmos-js 4 through @cosmjs/ledger-amino. Implemented
// here so Metro never loads those Node-stream based packages.

// The subset of @ledgerhq/hw-transport that the Cosmos app needs; throws TransportStatusError on other status words.
export interface LedgerApduTransport {
  send(cla: number, ins: number, p1: number, p2: number, data?: Buffer, statusList?: number[]): Promise<Buffer>;
}

export const COSMOS_APP_NAME = 'Cosmos';
// The APDUs below (INIT/ADD/LAST chunks, P2 0, 20-byte path) are the Cosmos app 2.x format; 1.x apps take a
// length-prefixed path and chunk indexes in P1/P2 instead.
export const MIN_COSMOS_APP_VERSION: readonly [number, number, number] = [2, 0, 0];

const CLA = 0x55;
const INS_GET_VERSION = 0x00;
const INS_SIGN_SECP256K1 = 0x02;
const INS_GET_ADDR_SECP256K1 = 0x04;
const DASHBOARD_CLA = 0xb0;
const INS_APP_INFO = 0x01;

export const SIGN_CHUNK_SIZE = 250;
export const PAYLOAD_TYPE = { INIT: 0x00, ADD: 0x01, LAST: 0x02 } as const;
// P2 for amino JSON sign bytes.
const P2_JSON = 0x00;
const HARDENED = 0x80000000;
// The app checks the HRP; the address it returns is ignored and re-derived per network.
const ADDRESS_HRP = 'cosmos';
const PUBLIC_KEY_LENGTH = 33;
const STATUS_LENGTH = 2;

export interface LedgerAppInfo {
  name: string;
  version: string;
}

export interface CosmosAppVersion {
  testMode: boolean;
  major: number;
  minor: number;
  patch: number;
}

const payloadOf = (response: Buffer): Buffer => response.slice(0, Math.max(0, response.length - STATUS_LENGTH));

// m/44'/118'/0'/0/{hdIndex} as five little-endian uint32 values.
export const serializeHdPath = (hdIndex: number): Buffer => {
  if (!isHdIndex(hdIndex)) {
    throw new LedgerError(LedgerErrorKind.DATA_REJECTED, 'Invalid account index');
  }

  const path = [44 + HARDENED, DEFAULT_COIN_TYPE + HARDENED, HARDENED, 0, hdIndex];
  const buffer = Buffer.alloc(path.length * 4);

  path.forEach((value, index) => buffer.writeUInt32LE(value, index * 4));
  return buffer;
};

// The path goes first, then the sign bytes in 250-byte chunks.
export const chunkSignPayload = (hdIndex: number, signBytes: Uint8Array): Buffer[] => {
  const chunks = [serializeHdPath(hdIndex)];
  const message = Buffer.from(signBytes);

  for (let offset = 0; offset < message.length; offset += SIGN_CHUNK_SIZE) {
    chunks.push(message.slice(offset, Math.min(offset + SIGN_CHUNK_SIZE, message.length)));
  }

  return chunks;
};

export const payloadTypeOf = (position: number, total: number): number =>
  (position === 0 ? PAYLOAD_TYPE.INIT : position === total - 1 ? PAYLOAD_TYPE.LAST : PAYLOAD_TYPE.ADD);

// The device answers with a DER signature; transactions carry the fixed 64-byte r||s form.
export const derToCompactSignature = (der: Uint8Array): Uint8Array => {
  try {
    return Secp256k1Signature.fromDer(der).toFixedLength();
  }
  catch (error) {
    throw new LedgerError(LedgerErrorKind.UNKNOWN, 'Your Ledger returned an unreadable signature', { cause: error });
  }
};

// Name of the app open on the device ("BOLOS" on the dashboard).
export const getAppInfo = async (transport: LedgerApduTransport): Promise<LedgerAppInfo> => {
  const payload = payloadOf(await transport.send(DASHBOARD_CLA, INS_APP_INFO, 0x00, 0x00));

  if (payload[0] !== 0x01) {
    throw new LedgerError(LedgerErrorKind.UNKNOWN, 'Unrecognized Ledger app info');
  }

  const nameLength = payload[1] ?? 0;
  const name = payload.slice(2, 2 + nameLength).toString('ascii');
  const versionLength = payload[2 + nameLength] ?? 0;
  const version = payload.slice(3 + nameLength, 3 + nameLength + versionLength).toString('ascii');

  return { name, version };
};

export const getCosmosAppVersion = async (transport: LedgerApduTransport): Promise<CosmosAppVersion> => {
  const payload = payloadOf(await transport.send(CLA, INS_GET_VERSION, 0x00, 0x00));
  const testMode = payload[0] !== 0;

  // Version fields are 1, 2 or 4 bytes wide depending on the app release.
  if (payload.length === 5 || payload.length === 9) {
    return { testMode, major: payload[1], minor: payload[2], patch: payload[3] };
  }

  if (payload.length === 8 || payload.length === 12) {
    return { testMode, major: payload.readUInt16BE(1), minor: payload.readUInt16BE(3), patch: payload.readUInt16BE(5) };
  }

  if (payload.length === 14 || payload.length === 18) {
    return { testMode, major: payload.readUInt32BE(1), minor: payload.readUInt32BE(5), patch: payload.readUInt32BE(9) };
  }

  throw new LedgerError(LedgerErrorKind.UNKNOWN, 'Unrecognized Cosmos app version');
};

export const isSupportedCosmosAppVersion = ({ major, minor, patch }: CosmosAppVersion): boolean => {
  const [minMajor, minMinor, minPatch] = MIN_COSMOS_APP_VERSION;

  return major !== minMajor ? major > minMajor : minor !== minMinor ? minor > minMinor : patch >= minPatch;
};

export const outdatedCosmosAppError = ({ major, minor, patch }: CosmosAppVersion): LedgerError =>
  new LedgerError(
    LedgerErrorKind.APP_OUTDATED,
    `Your Ledger has Cosmos app ${major}.${minor}.${patch}; Adena needs ${MIN_COSMOS_APP_VERSION.join('.')} or later. Update it with Ledger Live and try again.`,
  );

// Reading a key needs no approval on the device.
export const getPublicKey = async (transport: LedgerApduTransport, hdIndex: number): Promise<Uint8Array> => {
  const hrp = Buffer.from(ADDRESS_HRP, 'ascii');
  const data = Buffer.concat([Buffer.from([hrp.length]), hrp, serializeHdPath(hdIndex)]);
  const payload = payloadOf(await transport.send(CLA, INS_GET_ADDR_SECP256K1, 0x00, 0x00, data));

  if (payload.length < PUBLIC_KEY_LENGTH) {
    throw new LedgerError(LedgerErrorKind.UNKNOWN, 'Your Ledger returned an unreadable public key');
  }

  return Uint8Array.from(payload.slice(0, PUBLIC_KEY_LENGTH));
};

// Shows the sign bytes on the device and resolves once the user approves.
export const signAminoBytes = async (transport: LedgerApduTransport, hdIndex: number, signBytes: Uint8Array): Promise<Uint8Array> => {
  const chunks = chunkSignPayload(hdIndex, signBytes);
  let response: Buffer | undefined;

  for (const [position, chunk] of chunks.entries()) {
    response = await transport.send(CLA, INS_SIGN_SECP256K1, payloadTypeOf(position, chunks.length), P2_JSON, chunk);
  }

  return derToCompactSignature(payloadOf(response!));
};
