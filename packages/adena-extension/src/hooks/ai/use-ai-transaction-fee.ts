import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import type { AiTransactionFee } from '@common/ai/sign-ai-transaction';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import { mappedTransactionMessages } from '@common/mapper/transaction-mapper';
import { parseSimulateErrors } from '@common/utils/transaction-error-parser';
import { useAdenaContext, useWalletContext } from '@hooks/use-context';
import { useCurrentAccount } from '@hooks/use-current-account';
import { useNetwork } from '@hooks/use-network';
import { useFeeSufficiency } from '@hooks/wallet/use-fee-sufficiency';
import { useNetworkFee } from '@hooks/wallet/use-network-fee';
import { useQuery } from '@tanstack/react-query';

export interface AiTransactionFeeState {
  /** Null until it can be approved. */
  fee: AiTransactionFee | null;
  loading: boolean;
  /** Both in ugnot. */
  storageDeposit: number;
  storageRefund: number;
  error: string | null;
}

/** Simulates a proposal. Mount it only after the user asked to sign. */
export const useAiTransactionFee = (request: TransactionRequest): AiTransactionFeeState => {
  const { transactionService } = useAdenaContext();
  const { gnoProvider } = useWalletContext();
  const { currentAccount } = useCurrentAccount();
  const { currentNetwork } = useNetwork();

  const { data, isError } = useQuery({
    queryKey: ['ai', 'transaction-review', currentAccount?.id, currentNetwork.rpcUrl, request],
    queryFn: async () => {
      if (!currentAccount || !gnoProvider) throw new Error('No account');
      const [document, balance] = await Promise.all([
        transactionService.createDocument(currentAccount, request.chainId, request.messages, 'g'),
        gnoProvider.getBalance(request.owner, GNOT_TOKEN.denom),
      ]);
      return { document, balance };
    },
    enabled: currentAccount !== null && !!gnoProvider,
    // The balance may have changed since the last review.
    staleTime: 0,
    gcTime: 0,
  });
  const document = data?.document;
  const networkFee = useNetworkFee(document, true);
  const { isErrorNetworkFee, isErrorStorageDeposit } = useFeeSufficiency(document, data?.balance, networkFee);
  const { currentGasInfo, currentGasFeeRawAmount, currentStorageDeposits, isSimulateError } = networkFee;
  const loading = !isError && (!document || networkFee.isLoading);

  const errorOf = (): string | null => {
    if (isError) return 'The network fee could not be loaded. Cancel and try again.';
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

  return {
    fee: !loading && !error && gasWanted > 0 && currentGasFeeRawAmount > 0
      ? { gasWanted, gasFee: currentGasFeeRawAmount, rpcUrl: currentNetwork.rpcUrl }
      : null,
    loading,
    storageDeposit: currentStorageDeposits?.storageDeposit ?? 0,
    storageRefund: currentStorageDeposits?.unlockDeposit ?? 0,
    error,
  };
};
