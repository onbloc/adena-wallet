import { Tx, Wallet as Tm2Wallet } from '@gnolang/tm2-js-client';

import { decodeTxMessages, Document, documentToTx } from './../../utils/messages';
import { AddressKeyring } from './address-keyring';
import { HDWalletKeyring } from './hd-wallet-keyring';
import { isWeb3AuthKeyringType, Keyring } from './keyring';
import { LedgerKeyring } from './ledger-keyring';
import { MultisigKeyring } from './multisig-keyring';
import { PrivateKeyKeyring } from './private-key-keyring';
import { SessionKeyring } from './session-keyring';
import { Web3AuthKeyring } from './web3-auth-keyring';

export function isHDWalletKeyring(keyring: Keyring): keyring is HDWalletKeyring {
  return keyring.type === 'HD_WALLET';
}

export function isLedgerKeyring(keyring: Keyring): keyring is LedgerKeyring {
  return keyring.type === 'LEDGER';
}

export function isPrivateKeyKeyring(keyring: Keyring): keyring is PrivateKeyKeyring {
  return keyring.type === 'PRIVATE_KEY';
}

export function isWeb3AuthKeyring(keyring: Keyring): keyring is Web3AuthKeyring {
  return isWeb3AuthKeyringType(keyring.type);
}

export function isAddressKeyring(keyring: Keyring): keyring is AddressKeyring {
  return keyring.type === 'AIRGAP';
}

export function isMultisigKeyring(keyring: Keyring): keyring is MultisigKeyring {
  return keyring.type === 'MULTISIG';
}

export function isSessionKeyring(keyring: Keyring): keyring is SessionKeyring {
  return keyring.type === 'SESSION';
}

export function hasPrivateKey(
  keyring: Keyring,
): keyring is HDWalletKeyring | PrivateKeyKeyring | Web3AuthKeyring | SessionKeyring {
  if (isHDWalletKeyring(keyring)) {
    return true;
  }
  if (isPrivateKeyKeyring(keyring)) {
    return true;
  }
  if (isWeb3AuthKeyring(keyring)) {
    return true;
  }
  if (isSessionKeyring(keyring)) {
    return true;
  }
  return false;
}

export function useTm2Wallet(_document: Document): typeof Tm2Wallet {
  return Tm2Wallet;
}

export function makeSignedTx(wallet: Tm2Wallet, document: Document): Promise<Tx> {
  const tx = documentToTx(document);
  const decodeTxMessageFunction = decodeTxMessages;

  return wallet.signTransaction(tx, decodeTxMessageFunction, {
    ...(document.account_number && { accountNumber: document.account_number }),
    ...(document.sequence && { sequence: document.sequence }),
  });
}
