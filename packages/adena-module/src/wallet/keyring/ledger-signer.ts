import { encodeSecp256k1Pubkey, pubkeyToAddress } from '@cosmjs/amino';
import { LedgerConnector } from '@cosmjs/ledger-amino';
import { Signer } from '@gnolang/tm2-js-client';

import { Secp256k1, sha256 } from '../../crypto';
import { classifyLedgerError } from '../../ledger/ledger-errors';
import { HdPathLike, LedgerHdPath, toLedgerHdPath } from './hd-path';

const GNO_ADDRESS_PREFIX = 'g';

// A faithful re-implementation of tm2-js-client's LedgerSigner that derives from
// a full HD path (account'/change/addressIndex) instead of only an address index.
//
// tm2's LedgerSigner (and Wallet.fromLedger) build their path with
// generateHDPath(accountIndex), which hardcodes account'/change to 0. Routing
// through Wallet.fromSigner with this signer lets a Ledger sign at any Adena path
// while keeping the exact byte pipeline (connector.getPubkey / connector.sign)
// tm2 uses, so signatures stay identical for the address-index-only case.
export class FullPathLedgerSigner implements Signer {
  private readonly connector: LedgerConnector;
  private readonly hdPath: LedgerHdPath;
  private readonly addressPrefix: string;

  constructor(
    connector: LedgerConnector,
    hdPath: HdPathLike,
    addressPrefix: string = GNO_ADDRESS_PREFIX,
  ) {
    this.connector = connector;
    this.hdPath = toLedgerHdPath(hdPath);
    this.addressPrefix = addressPrefix;
  }

  getAddress = async (): Promise<string> => {
    return pubkeyToAddress(
      encodeSecp256k1Pubkey(await this.connector.getPubkey(this.hdPath)),
      this.addressPrefix,
    );
  };

  getPublicKey = async (): Promise<Uint8Array> => {
    return this.connector.getPubkey(this.hdPath);
  };

  getPrivateKey = async (): Promise<Uint8Array> => {
    throw new Error('Ledger does not support private key exports');
  };

  // Classified like LedgerKeyring.signRaw so callers can match on `kind`.
  signData = async (data: Uint8Array): Promise<Uint8Array> => {
    try {
      return await this.connector.sign(data, this.hdPath);
    }
    catch (err) {
      throw classifyLedgerError(err);
    }
  };

  verifySignature = async (data: Uint8Array, signature: Uint8Array): Promise<boolean> => {
    const publicKey = await this.getPublicKey();
    return Secp256k1.verifySignature(signature, sha256(data), publicKey);
  };
}
