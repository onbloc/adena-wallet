import { useAdenaContext } from '@hooks/use-context';
import { TransactionInfo } from '@types';

import { useAiHistory } from './use-ai-history';

export interface OwnHistory {
  transactions: TransactionInfo[];
  /** All of it was read, so what it does not hold did not happen. */
  complete: boolean;
  isSuccess: boolean;
}

/** The account's history on this network, as far as the AI screens read it. */
export const useOwnHistory = (): OwnHistory => {
  const { transactionHistoryService } = useAdenaContext();
  const history = useAiHistory();
  const transactions = history.data?.transactions ?? [];
  return {
    transactions,
    // The indexer source hides its errors, and an empty answer can be one too.
    complete: transactionHistoryService.supportedApi && history.isSuccess && !history.isFetching
      && transactions.length > 0 && !history.data?.page.hasNext,
    isSuccess: history.isSuccess,
  };
};
