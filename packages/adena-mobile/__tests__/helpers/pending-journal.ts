import { TransactionPendingError } from '../../src/core/errors';
import { Account } from '../../src/domain/account';
import { Network } from '../../src/domain/network';
import { BroadcastResult, SignerSequence, TransactionDraft } from '../../src/domain/transaction';
import { PendingBroadcastRepository } from '../../src/repositories/pending-broadcast.repository';
import { SignAndBroadcastOptions } from '../../src/services/transaction.service';

// What signAndBroadcast journals before sending; a replacement joins the single record it replaces.
export const journalPending = (repository: PendingBroadcastRepository, accountId: string, chainId: string, hash: string, replacePending = false, pin?: SignerSequence): void => {
  if (repository.find(accountId, chainId, hash)) {
    return;
  }

  const records = repository.list(accountId, chainId);

  if (replacePending && records.length === 1) {
    repository.update({ ...records[0], hashes: [...records[0].hashes, hash] });
    return;
  }

  repository.add({ hashes: [hash], accountId, chainId, createdAt: Date.now(), ...pin });
};

type SignAndBroadcast = (draft: TransactionDraft, account: Account, network: Network, options?: SignAndBroadcastOptions) => Promise<BroadcastResult>;

// Wraps a signAndBroadcast mock so a tx left unknown or only in the mempool stays journaled, as the real service does.
// A hash the mock journaled itself is left alone, so a test can settle (remove) it before the response arrives.
export const journaling = (mock: SignAndBroadcast, repository: PendingBroadcastRepository): SignAndBroadcast =>
  async (draft, account, network, options = {}) => {
    const outcome = mock(draft, account, network, options);
    const journaledByMock = new Set(repository.list(account.id, network.chainId).flatMap(record => record.hashes));
    const journal = (hash: string): void => {
      if (!journaledByMock.has(hash)) {
        journalPending(repository, account.id, network.chainId, hash, options.replacePending !== undefined);
      }
    };

    try {
      const result = await outcome;

      if (!result.committed) {
        journal(result.hash);
      }

      return result;
    }
    catch (error) {
      if (error instanceof TransactionPendingError) {
        journal(error.hash);
      }

      throw error;
    }
  };

// SwapService.submit stand-in for a swap only accepted into the mempool, journaled like signAndBroadcast does.
// `pin` is the signed sequence a later replacement review pins to.
export const submittedPending = (repository: PendingBroadcastRepository, result: BroadcastResult, pin?: SignerSequence) =>
  async (prepared: { account: Account; network: Network }, _fee: unknown, options: SignAndBroadcastOptions = {}): Promise<BroadcastResult> => {
    journalPending(repository, prepared.account.id, prepared.network.chainId, result.hash, options.replacePending !== undefined, pin);
    return result;
  };
