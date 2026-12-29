import type { Tx } from '@gnolang/tm2-js-client';
import type { TransactionService } from '@services/index';
import { Account, AdenaLedgerConnector, Document, isLedgerAccount, LedgerAccount, LedgerError, Wallet } from 'adena-module';

import { findSigningAccount } from './ai-login';
import { AiTransactionError } from './ai-transaction-messages';
import type { SignedAiTransaction } from './request-ai-transaction';

const DEVICE_RETRY_MS = 1_000;
// What the user can still change on the device. Anything else would fail again.
const WAITING_KINDS: readonly LedgerError['kind'][] = ['DeviceLocked', 'AppNotOpen', 'Timeout', 'TransportFailed'];

const deviceFailure = ({ kind }: LedgerError): AiTransactionError => {
  switch (kind) {
    case 'UserRejected':
      return new AiTransactionError('device_rejected');
    case 'AccountMismatch':
      return new AiTransactionError('device_mismatch');
    case 'DataRejected':
      return new AiTransactionError('device_unreadable');
    default:
      return new AiTransactionError('device_failed');
  }
};

export interface AiSigningWallet {
  wallet: Wallet | null;
  currentAccount: Account | null;
  transactionService: TransactionService;
}

/** The network fee the user approved, in ugnot. */
export interface AiTransactionFee {
  gasWanted: number;
  gasFee: number;
  /** The node it was estimated on. The transaction is sent to no other one. */
  rpcUrl: string;
}

/** Needs no key or device, so nothing delays it after the last check. */
const broadcastSigned = (
  transactionService: TransactionService, signed: Tx, maySend?: () => Promise<boolean>,
): Promise<unknown> =>
  transactionService.getGnoProvider().sendTransactionCommit(transactionService.encodeTransaction(signed), maySend);

const assertDeviceCanGoOn = (request: Pick<AiSigningRequest, 'expiresAt'>, signal: AbortSignal): void => {
  if (signal.aborted) throw new AiTransactionError('cancelled');
  if (Date.now() >= request.expiresAt) throw new AiTransactionError('expired');
};

/** A checked proposal, or messages the wallet made itself. */
export interface AiSigningRequest {
  chainId: string;
  expiresAt: number;
  messages: readonly unknown[];
}

/** Waits for a device that is not ready until the user cancels or the proposal expires. */
const signWithLedger = async (
  { transactionService }: AiSigningWallet,
  account: LedgerAccount,
  document: Document,
  request: AiSigningRequest,
  signal: AbortSignal,
): Promise<SignedAiTransaction> => {
  for (;;) {
    assertDeviceCanGoOn(request, signal);
    // Refuses while the device still shows a prompt that was cancelled here.
    const transport = await AdenaLedgerConnector.openConnected().catch(() => null);
    if (transport) {
      const release = (): Promise<void> => transport.close().catch(() => undefined);
      try {
        assertDeviceCanGoOn(request, signal);
        const connector = AdenaLedgerConnector.fromTransport(transport);
        const { signed, sequence } = await transactionService.createTransactionWithLedger(connector, account, document);
        return {
          hash: transactionService.createHash(signed),
          sequence: Number(sequence),
          broadcast: maySend => broadcastSigned(transactionService, signed, maySend),
          release,
        };
      }
      catch (error) {
        await release();
        if (!(error instanceof LedgerError)) throw error;
        console.warn(error);
        if (!WAITING_KINDS.includes(error.kind)) throw deviceFailure(error);
      }
    }
    await new Promise(resolve => setTimeout(resolve, DEVICE_RETRY_MS));
  }
};

/** Signs exactly the messages of the checked request, with the fee the user saw. */
export const signAiTransaction = async (
  signing: AiSigningWallet,
  request: AiSigningRequest,
  signer: string,
  fee: AiTransactionFee,
  signal: AbortSignal,
): Promise<SignedAiTransaction> => {
  const { wallet, currentAccount, transactionService } = signing;
  const account = await findSigningAccount(wallet?.accounts ?? [], currentAccount, signer);
  const document = await transactionService.createDocument(
    account, request.chainId, [...request.messages], 'g', fee.gasWanted, fee.gasFee,
  );
  if (isLedgerAccount(account)) return signWithLedger(signing, account, document, request, signal);

  if (!wallet) throw new AiTransactionError('wallet_locked');
  const signingWallet = wallet.clone();
  signingWallet.currentAccountId = account.id;
  const { signed, sequence } = await transactionService.createTransaction(signingWallet, account, document);
  return {
    hash: transactionService.createHash(signed),
    sequence: Number(sequence),
    broadcast: maySend => broadcastSigned(transactionService, signed, maySend),
  };
};
