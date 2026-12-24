import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import type { Tx } from '@gnolang/tm2-js-client';
import type { TransactionService } from '@services/index';
import { Account, AdenaLedgerConnector, Document, isLedgerAccount, LedgerAccount, LedgerError, Wallet } from 'adena-module';

import { findSigningAccount } from './ai-login';
import { AiTransactionError } from './ai-transaction-messages';
import type { SignedAiTransaction } from './request-ai-transaction';

const DEVICE_RETRY_MS = 1_000;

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
const broadcastSigned = (transactionService: TransactionService, signed: Tx): Promise<unknown> =>
  transactionService.getGnoProvider().sendTransactionCommit(transactionService.encodeTransaction(signed));

const assertDeviceCanGoOn = (request: TransactionRequest, signal: AbortSignal): void => {
  if (signal.aborted) throw new AiTransactionError('cancelled');
  if (Date.now() >= request.expiresAt) throw new AiTransactionError('expired');
};

/** Asks again until the device answers, the user cancels or the proposal expires. */
const signWithLedger = async (
  { transactionService }: AiSigningWallet,
  account: LedgerAccount,
  document: Document,
  request: TransactionRequest,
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
        const { signed } = await transactionService.createTransactionWithLedger(connector, account, document);
        return {
          hash: transactionService.createHash(signed),
          broadcast: () => broadcastSigned(transactionService, signed),
          release,
        };
      }
      catch (error) {
        await release();
        if (error instanceof AiTransactionError) throw error;
        if (error instanceof LedgerError && error.kind === 'UserRejected') throw new AiTransactionError('device_rejected');
        if (error instanceof LedgerError && error.kind === 'AccountMismatch') throw new AiTransactionError('device_mismatch');
        // The same bytes never succeed, so trying again would only wait.
        if (error instanceof LedgerError && error.kind === 'DataRejected') throw new AiTransactionError('device_unreadable');
        console.warn(error);
      }
    }
    await new Promise(resolve => setTimeout(resolve, DEVICE_RETRY_MS));
  }
};

/** Signs exactly the messages of the checked request, with the fee the user saw. */
export const signAiTransaction = async (
  signing: AiSigningWallet,
  request: TransactionRequest,
  signer: string,
  fee: AiTransactionFee,
  signal: AbortSignal,
): Promise<SignedAiTransaction> => {
  const { wallet, currentAccount, transactionService } = signing;
  const account = await findSigningAccount(wallet?.accounts ?? [], currentAccount, signer);
  const document = await transactionService.createDocument(
    account, request.chainId, request.messages, 'g', fee.gasWanted, fee.gasFee,
  );
  if (isLedgerAccount(account)) return signWithLedger(signing, account, document, request, signal);

  if (!wallet) throw new AiTransactionError('wallet_locked');
  const signingWallet = wallet.clone();
  signingWallet.currentAccountId = account.id;
  const { signed } = await transactionService.createTransaction(signingWallet, account, document);
  return {
    hash: transactionService.createHash(signed),
    broadcast: () => broadcastSigned(transactionService, signed),
  };
};
