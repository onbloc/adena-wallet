import { TransactionHistoryMapper } from '@repositories/transaction/mapper/transaction-history-mapper';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { TransactionInfo } from '@types';
import { useMemo } from 'react';

import { useGetAllGRC721Collections } from './nft/use-get-all-grc721-collections';
import { useAdenaContext } from './use-context';
import { useGRC20Tokens } from './use-grc20-tokens';
import { useNetwork } from './use-network';
import { useTokenMetainfo } from './use-token-metainfo';

export interface UseMakeTransactionsWithTimeReturn {
  status: 'loading' | 'error' | 'success';
  isLoading: boolean;
  isFetched: boolean;
  isFetching: boolean;
  data: { title: string; transactions: TransactionInfo[] }[] | null | undefined;
}

export const useMakeTransactionsWithTime = (
  key: string,
  transactions: TransactionInfo[] | null | undefined,
): UseMakeTransactionsWithTimeReturn => {
  const { currentNetwork } = useNetwork();
  const { transactionHistoryService } = useAdenaContext();
  const {
    allTokenMetainfos,
    currentTokenMetainfos,
    tokenLogoMap,
    getTokenAmount,
    getTransactionTokenImage,
  } = useTokenMetainfo();
  const { isFetched: isFetchedTokens } = useGRC20Tokens();
  const { data: grc721Collections = [], isFetched: isFetchedGRC721Collections }
    = useGetAllGRC721Collections();

  const queryClient = useQueryClient();

  // Rebuild the rows when either token source changes what it resolves.
  const tokenSourceKey = useMemo(() => {
    const resourceLogoCount = Object.values(tokenLogoMap).filter(Boolean).length;
    const accountTokens = currentTokenMetainfos
      .map(token => `${token.tokenId}:${token.symbol}:${token.decimals}:${token.image}`)
      .join('|');
    return `${resourceLogoCount}/${Object.keys(tokenLogoMap).length}/${accountTokens}`;
  }, [tokenLogoMap, currentTokenMetainfos]);

  const { status, isPending: isLoading, isFetched, isFetching, data } = useQuery({
    queryKey: [
      'useMakeTransactionsWithTime',
      currentNetwork.chainId,
      tokenSourceKey,
      transactions?.length,
      key || '',
    ],

    queryFn: () => {
      if (!transactions || !grc721Collections) {
        return null;
      }

      return Promise.all(
        transactions.map(async (transaction) => {
          let time: string | null = transaction.date;

          if (!transactionHistoryService.supportedApi) {
            time = await queryClient.fetchQuery({
              queryKey: ['blockTime', currentNetwork.networkId, transaction.height || 1],
              queryFn: () => transactionHistoryService.fetchBlockTime(Number(transaction.height || 1)),
              staleTime: Infinity,
            });
          }

          if (transaction.type === 'TRANSFER_GRC721') {
            const amount = transaction.amount;
            const collection = grc721Collections.find(
              collection => collection.packagePath === amount.denom,
            );
            return {
              ...transaction,
              amount: {
                ...amount,
                denom: collection?.symbol || amount.denom,
              },
              networkFee: getTokenAmount(
                transaction.networkFee || {
                  value: '0',
                  denom: 'GNOT',
                },
              ),
              logo: collection?.packagePath || '',
              date: time || '',
            };
          }
          return {
            ...transaction,
            amount: getTokenAmount(transaction.amount),
            networkFee: getTokenAmount(
              transaction.networkFee || {
                value: '0',
                denom: 'GNOT',
              },
            ),
            logo: getTransactionTokenImage(transaction.amount.denom) || '',
            date: time || '',
          };
        }),
      );
    },

    select: (data) => {
      if (!data) {
        return null;
      }

      return TransactionHistoryMapper.queryToDisplay(data);
    },

    enabled:
      !!transactionHistoryService.supported
      && !!transactions
      && isFetchedTokens
      && (!transactionHistoryService.supportedIndexer || isFetchedGRC721Collections)
      && !!allTokenMetainfos
      && tokenLogoMap !== null,

    placeholderData: keepPreviousData,
  });

  // react-query v5 renamed `loading` to `pending`; callers keep the old name.
  return {
    status: status === 'pending' ? 'loading' : status,
    isLoading,
    isFetched,
    isFetching,
    data,
  };
};
