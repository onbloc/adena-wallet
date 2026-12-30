import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import type { AiTransactionFee } from '@common/ai/sign-ai-transaction';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import { mappedTransactionMessages } from '@common/mapper/transaction-mapper';
import { parseSimulateErrors } from '@common/utils/transaction-error-parser';
import { useAdenaContext, useWalletContext } from '@hooks/use-context';
import { useCurrentAccount } from '@hooks/use-current-account';
import { useNetwork } from '@hooks/use-network';
import { GET_ESTIMATE_GAS_KEY } from '@hooks/wallet/transaction-gas/use-get-estimate-gas';
import { useFeeSufficiency } from '@hooks/wallet/use-fee-sufficiency';
import { useNetworkFee } from '@hooks/wallet/use-network-fee';
import { useQuery, useQueryClient } from '@tanstack/react-query';

export interface AiTransactionFeeState {
  /** Null until it can be approved. */
  fee: AiTransactionFee | null;
  /** The estimate in ugnot, also when the balance does not cover it. Only to show. */
  estimatedGasFee: number | null;
  loading: boolean;
  /** The own GNOT balance in ugnot; null until it is read. */
  balance: number | null;
  /** Both in ugnot. */
  storageDeposit: number;
  storageRefund: number;
  error: string | null;
  /** The latest simulation passed; the fee may be an earlier one's. */
  simulationPassed: boolean;
  /** Reads the balance and simulates again, without keeping the earlier result. */
  refresh: () => void;
}

type FeeRequest = Pick<TransactionRequest, 'chainId' | 'owner' | 'messages'>;

/** The smallest send, only to learn what a send to this address costs. */
export const smallestSend = (chainId: string, owner: string, recipient: string): FeeRequest => ({
  chainId,
  owner,
  messages: [{
    type: '/bank.MsgSend',
    value: { from_address: owner, to_address: recipient, amount: `1${GNOT_TOKEN.denom}` },
  }],
});

/** Simulates a proposal. Enable it only for the one the user is about to sign. */
export const useAiTransactionFee = (
  request: FeeRequest,
  enabled = true,
): AiTransactionFeeState => {
  const { transactionService } = useAdenaContext();
  const { gnoProvider } = useWalletContext();
  const { currentAccount, currentAddress } = useCurrentAccount();
  const queryClient = useQueryClient();
  const { currentNetwork } = useNetwork();

  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: ['ai', 'transaction-review', currentAccount?.id, currentNetwork.rpcUrl, request],
    queryFn: async () => {
      if (!currentAccount || !gnoProvider) throw new Error('No account');
      const [document, balance] = await Promise.all([
        transactionService.createDocument(currentAccount, request.chainId, request.messages, 'g'),
        gnoProvider.getBalance(request.owner, GNOT_TOKEN.denom),
      ]);
      return { document, balance };
    },
    enabled: enabled && currentAccount !== null && !!gnoProvider,
    // The balance may have changed since the last review.
    staleTime: 0,
    gcTime: 0,
  });
  // A disabled query keeps its data, and that document would still be simulated every few seconds.
  const document = enabled ? data?.document : undefined;
  const networkFee = useNetworkFee(document, true);
  const { isErrorNetworkFee, isErrorStorageDeposit } = useFeeSufficiency(document, data?.balance, networkFee);
  const { currentGasInfo, currentGasFeeRawAmount, currentStorageDeposits, isSimulateError } = networkFee;
  const loading = !isError && (isFetching || !document || networkFee.isLoading);

  const errorOf = (): string | null => {
    if (isError) return 'The network fee could not be loaded. Try again.';
    if (loading || !document) return null;
    if (isErrorNetworkFee) return 'Not enough GNOT for the amount and the network fee.';
    if (isErrorStorageDeposit) return 'Not enough GNOT for the storage deposit.';
    if (!isSimulateError) return null;
    const { globalErrorMessage, messageErrors } = parseSimulateErrors(
      currentGasInfo?.simulateErrorMessage || null,
      mappedTransactionMessages(document.msgs),
    );
    return globalErrorMessage || messageErrors.filter(Boolean).join(' ') || 'This transaction would fail.';
  };
  const error = errorOf();
  const gasWanted = currentGasInfo?.gasWanted ?? 0;
  const estimated = !loading && !isError && !isSimulateError && gasWanted > 0 && currentGasFeeRawAmount > 0;

  return {
    estimatedGasFee: estimated ? currentGasFeeRawAmount : null,
    fee: estimated && !error
      ? { gasWanted, gasFee: currentGasFeeRawAmount, rpcUrl: currentNetwork.rpcUrl }
      : null,
    loading,
    balance: data?.balance ?? null,
    storageDeposit: currentStorageDeposits?.storageDeposit ?? 0,
    storageRefund: currentStorageDeposits?.unlockDeposit ?? 0,
    error,
    simulationPassed: networkFee.simulationPassed,
    refresh: () => {
      // The gas estimate keeps an earlier success over a later failure, so it is dropped first.
      queryClient
        .resetQueries({ queryKey: [currentAccount?.id, currentAddress, GET_ESTIMATE_GAS_KEY] })
        .catch(console.warn);
      refetch().catch(console.warn);
    },
  };
};
