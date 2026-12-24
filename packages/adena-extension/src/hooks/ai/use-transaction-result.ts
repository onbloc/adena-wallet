import type { AiActivity } from '@common/ai/ai-activity';
import { AiTransactionResult, fetchTransactionResult } from '@common/ai/transaction-result';
import { getGrc20RegConfig } from '@common/utils/grc20reg-config';
import { useNetwork } from '@hooks/use-network';
import { useQuery } from '@tanstack/react-query';

// A node can know a new transaction a little after its block.
const RETRIES = 4;
const RETRY_DELAY_MS = 1_500;

export interface TransactionResultState {
  result: AiTransactionResult | null;
  loading: boolean;
  retry: () => void;
}

/** What the nodes of the wallet say about a finished transaction. */
export const useTransactionResult = (
  { chainId, owner, hash, state }: Pick<AiActivity, 'chainId' | 'owner' | 'hash' | 'state'>,
): TransactionResultState => {
  const { currentNetwork } = useNetwork();
  const { rpcUrl, fallbackRPCUrl } = currentNetwork;
  const rpcUrls = fallbackRPCUrl ? [rpcUrl, fallbackRPCUrl] : [rpcUrl];
  const enabled = !!hash && currentNetwork.chainId === chainId;
  const { data, isFetching, refetch } = useQuery({
    queryKey: ['ai', 'transaction-result', rpcUrls, chainId, owner, hash, state],
    queryFn: async () => {
      const { tokenPackages } = getGrc20RegConfig(chainId);
      const result = await fetchTransactionResult(rpcUrls, { hash: hash ?? '', owner, tokenPackages });
      if (result.success !== (state === 'confirmed')) throw new Error('The node and the record do not agree');
      return result;
    },
    enabled,
    // A block does not change.
    staleTime: Infinity,
    retry: RETRIES,
    retryDelay: RETRY_DELAY_MS,
  });
  return {
    result: data ?? null,
    loading: isFetching,
    retry: () => {
      refetch().catch(console.warn);
    },
  };
};
