import type { AiActivity } from '@common/ai/ai-activity';
import { checkRecipients, RecipientCheck } from '@common/ai/recipient-check';
import { useAdenaContext } from '@hooks/use-context';

import { useAiHistory } from './use-ai-history';

/** Undefined while the history is read. */
export const useRecipientCheck = (
  activities: AiActivity[] | null | undefined,
): (request: Parameters<typeof checkRecipients>[0]) => RecipientCheck[] | undefined => {
  const { transactionHistoryService } = useAdenaContext();
  const history = useAiHistory();
  const transactions = history.data?.transactions ?? [];
  const sends = {
    transactions,
    // The indexer source hides its errors, and an empty answer can be one too.
    complete: transactionHistoryService.supportedApi && history.isSuccess && !history.isFetching
      && transactions.length > 0 && !history.data?.page.hasNext,
  };
  return request => (history.isLoading ? undefined : checkRecipients(request, sends, activities ?? []));
};
