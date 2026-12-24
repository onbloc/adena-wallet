import { countRealmCalls } from '@common/ai/realm-usage';
import type { TokenLookup } from '@common/ai/transaction-text';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import { parseTokenDecimals } from '@common/utils/token-decimals';
import { isGRC20TokenModel } from '@common/validation/validation-token';
import { useAdenaContext } from '@hooks/use-context';
import { useTokenMetainfo } from '@hooks/use-token-metainfo';

import { useAiHistory } from './use-ai-history';

/** How often the account called a realm; `complete` is false when not all of its history was read. */
export interface RealmUse {
  count: number;
  complete: boolean;
}

/** The wallet's own metadata of a token, found by its exact path. */
export const useAiTokenLookup = (): TokenLookup => {
  const { allTokenMetainfos, currentTokenMetainfos } = useTokenMetainfo();
  return (path) => {
    if (path === GNOT_TOKEN.denom) return { symbol: GNOT_TOKEN.symbol, decimals: GNOT_TOKEN.decimals };
    const token = [...(allTokenMetainfos ?? []), ...(currentTokenMetainfos ?? [])]
      .find(model => isGRC20TokenModel(model) && model.tokenId === path);
    const decimals = token ? parseTokenDecimals(token.decimals) : null;
    return token && decimals !== null ? { symbol: token.symbol, decimals } : null;
  };
};

export const useAiRealmUses = (): ((path: string) => RealmUse) => {
  const { transactionHistoryService } = useAdenaContext();
  const history = useAiHistory();
  const transactions = history.data?.transactions ?? [];
  // The indexer source hides its errors, so only the API can say that it read everything.
  const complete = transactionHistoryService.supportedApi && history.isSuccess && !history.data?.page.hasNext;
  return path => ({ count: countRealmCalls(transactions, called => called === path), complete });
};
