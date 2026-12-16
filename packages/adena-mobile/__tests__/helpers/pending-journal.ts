import { TransactionPendingError } from '../../src/core/errors';
import { Account } from '../../src/domain/account';
import { Network } from '../../src/domain/network';
import { BroadcastResult, TransactionDraft } from '../../src/domain/transaction';
import { PendingBroadcastRepository } from '../../src/repositories/pending-broadcast.repository';
import { SignAndBroadcastOptions } from '../../src/services/transaction.service';

// What signAndBroadcast journals before sending; a replacement joins the single record it replaces.
export const journalPending = (repository: PendingBroadcastRepository, accountId: string, chainId: string, hash: string, replacePending = false): void => {
  if (repository.find(accountId, chainId, hash)) {
    return;
  }

  const records = repository.list(accountId, chainId);

  if (replacePending && records.length === 1) {
    repository.update({ ...records[0], hashes: [...records[0].hashes, hash] });
    return;
  }

  repository.add({ hashes: [hash], accountId, chainId, createdAt: Date.now() });
};

type SignAndBroadcast = (draft: TransactionDraft, account: Account, network: Network, options?: SignAndBroadcastOptions) => Promise<BroadcastResult>;

// Wraps a signAndBroadcast mock so a tx left unknown or only in the mempool stays journaled, as the real service does.
export const journaling = (mock: SignAndBroadcast, repository: PendingBroadcastRepository): SignAndBroadcast =>
  async (draft, account, network, options = {}) => {
    try {
      const result = await mock(draft, account, network, options);

      if (!result.committed) {
        journalPending(repository, account.id, network.chainId, result.hash, options.replacePending);
      }

      return result;
    }
    catch (error) {
      if (error instanceof TransactionPendingError) {
        journalPending(repository, account.id, network.chainId, error.hash, options.replacePending);
      }

      throw error;
    }
  };

// SwapService.submit stand-in for a swap only accepted into the mempool, journaled like signAndBroadcast does.
export const submittedPending = (repository: PendingBroadcastRepository, result: BroadcastResult) =>
  async (prepared: { account: Account; network: Network }, _fee: unknown, options: SignAndBroadcastOptions = {}): Promise<BroadcastResult> => {
    journalPending(repository, prepared.account.id, prepared.network.chainId, result.hash, options.replacePending);
    return result;
  };
