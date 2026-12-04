import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { toApprovalReview, toTransferReview, TransactionReview, TransactionReviewSheetProps } from '../components/molecules';
import { toErrorMessage } from '../core/error-message';
import { useContainer } from '../di/container-provider';
import { Account } from '../domain/account';
import { AiDraft, AiDraftOutcome, AiRealmCallDraft } from '../domain/ai';
import { FeeEstimate } from '../domain/fee';
import { Network } from '../domain/network';
import { queryKeys } from '../queries/query-keys';
import { useTokenPricesQuery } from '../queries/token.queries';
import { PriceService } from '../services/price.service';
import { useToastStore } from '../stores/toast.store';
import { addAmount, formatTokenAmount, parseCoin } from '../utils/amount';
import { useFeeSelection } from './use-fee-selection';
import { usePendingBroadcast } from './use-pending-broadcast';

interface ReviewState {
  draft: AiDraft;
  estimate: FeeEstimate;
  replacesPending: boolean;
}

export type AiDraftSettled = (id: string, outcome: Exclude<AiDraftOutcome, 'dismissed'>, message?: string) => void;

// "1000000ugnot" -> "1 GNOT"; a denom the network does not name stays in its raw units.
const formatCoins = (coins: string, network: Network): string => coins.split(',').map((coin) => {
  const parsed = parseCoin(coin);

  if (!parsed) {
    return coin;
  }

  return parsed.denom === network.feeToken.denom
    ? `${formatTokenAmount(parsed.amount, network.feeToken.decimals)} ${network.feeToken.symbol}`
    : `${parsed.amount} ${parsed.denom}`;
}).join(', ');

// A realm call as the shared transaction review shows it: the function as the headline, then every value the user will sign.
const realmCallReview = (draft: AiRealmCallDraft, base: Pick<TransactionReview, 'fee'>): TransactionReview => ({
  title: 'Review transaction',
  confirmLabel: 'Confirm',
  headline: { label: draft.func, sublabel: draft.pkgPath },
  rows: [
    { label: 'Network', value: draft.network.networkName, emphasis: true },
    ...draft.args.map(arg => ({ label: `${arg.name} · ${arg.type}`, value: arg.value, multiline: true })),
    ...(draft.send ? [{ label: 'Attached coins', value: formatCoins(draft.send, draft.network), emphasis: true }] : []),
  ],
  fee: base.fee,
});

// Reviews and signs what the assistant prepared: a transfer or a realm call, both through the app's own signing.
export const useAiDraftReview = (
  account: Account | null,
  network: Network,
  onSettled: AiDraftSettled,
): { review?: TransactionReviewSheetProps; activeId?: string; open: (draft: AiDraft) => Promise<void>; invalidate: () => void } => {
  const { transactionService, accountService, networkService, keyringSession } = useContainer();
  const queryClient = useQueryClient();
  const toast = useToastStore(state => state.show);
  const [prepared, setPrepared] = useState<ReviewState>();
  const [error, setError] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const operationRef = useRef(0);
  const sendingRef = useRef(false);
  const liveRef = useRef(true);
  const fee = useFeeSelection(prepared?.estimate ?? null, prepared?.draft.network ?? network);
  const prices = useTokenPricesQuery(prepared?.draft.network ?? network, prepared?.draft.kind === 'transfer' ? [prepared.draft.token] : []);
  const committed = useCallback((): void => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.balances() });
    void queryClient.invalidateQueries({ queryKey: [...queryKeys.all, 'activities'] });
    toast('Transaction confirmed', 'success');
  }, [queryClient, toast]);
  const pending = usePendingBroadcast(account, network, committed);

  const assertScope = (reviewed: AiDraft): void => {
    const selected = accountService.getCurrentAccount();
    const current = networkService.getCurrentNetwork();

    if (!liveRef.current || !keyringSession.isUnlocked() || AppState.currentState === 'background'
      || selected?.id !== reviewed.account.id || selected.publicKey !== reviewed.account.publicKey
      || current.id !== reviewed.network.id || current.chainId !== reviewed.network.chainId
      || current.rpcUrl !== reviewed.network.rpcUrl) {
      throw new Error('Wallet context changed. Prepare the transaction again.');
    }
  };

  const invalidate = useCallback((): void => {
    operationRef.current++;
    setPrepared(undefined);
    setError(undefined);
  }, []);

  useEffect(() => {
    liveRef.current = true;

    return (): void => {
      liveRef.current = false;
      operationRef.current++;
    };
  }, []);

  const open = async (reviewed: AiDraft): Promise<void> => {
    if (sendingRef.current) {
      return;
    }

    assertScope(reviewed);

    if (!pending.canSend) {
      throw new Error(pending.notice ?? 'A previous transaction is not confirmed yet.');
    }

    const token = ++operationRef.current;
    const estimate = await transactionService.estimateFee(reviewed.draft, reviewed.account, reviewed.network, { signing: false });

    if (token !== operationRef.current) {
      return;
    }

    assertScope(reviewed);
    fee.reset();
    setError(undefined);
    setPrepared({ draft: reviewed, estimate, replacesPending: pending.replacesPending });
  };

  const confirm = async (): Promise<void> => {
    if (sendingRef.current || !prepared || !fee.fee || fee.fee.tooLow) {
      return;
    }

    const { draft: reviewed, estimate, replacesPending } = prepared;
    const token = operationRef.current;
    let signed = false;

    sendingRef.current = true;
    setConfirming(true);
    setError(undefined);

    try {
      assertScope(reviewed);

      if (!pending.canSend) {
        throw new Error(pending.notice ?? 'A previous transaction is not confirmed yet.');
      }

      const draft = { ...reviewed.draft, fee: { gasWanted: fee.fee.gasWanted, gasFee: fee.fee.gasFee } };

      await transactionService.assertSufficientFunds(
        draft,
        reviewed.account,
        reviewed.network,
        reviewed.kind === 'transfer' ? { token: reviewed.token, amount: reviewed.amount } : undefined,
        estimate.storageDeposit,
        reviewed.kind === 'realm-call' ? reviewed.send : undefined,
      );

      if (token !== operationRef.current) {
        return;
      }

      assertScope(reviewed);

      const result = await transactionService.signAndBroadcast(draft, reviewed.account, reviewed.network, {
        replacePending: replacesPending,
        onSigned: (): void => { signed = true; },
      });

      if (result.committed) {
        committed();
        onSettled(reviewed.id, 'sent');
      }
      else {
        pending.trackSubmitted(result, reviewed.account, reviewed.network);
        onSettled(reviewed.id, 'submitted', 'Submitted. Confirmation is pending.');
      }

      setPrepared(undefined);
    }
    catch (failure) {
      if (pending.track(failure, reviewed.account, reviewed.network) || signed) {
        onSettled(reviewed.id, 'unconfirmed', 'Outcome not confirmed. Check Activity before sending again.');
        setPrepared(undefined);
      }
      else if (token === operationRef.current && liveRef.current) {
        setError(toErrorMessage(failure));
      }
    }
    finally {
      sendingRef.current = false;

      if (liveRef.current) {
        setConfirming(false);
      }
    }
  };

  let review: TransactionReviewSheetProps | undefined;

  if (prepared && fee.fee) {
    const { draft: reviewed, estimate } = prepared;
    let content: TransactionReview;

    if (reviewed.kind === 'realm-call') {
      content = realmCallReview(reviewed, { fee: fee.selectorProps });
    }
    else if (reviewed.kind === 'approval') {
      const { token } = reviewed;

      content = toApprovalReview({
        review: {
          amountLabel: `${formatTokenAmount(reviewed.amount, token.decimals)} ${token.symbol}`,
          spenderName: reviewed.spenderName
            ?? accountService.getAccounts().find(item => accountService.getAddress(item, reviewed.network) === reviewed.spenderAddress)?.name,
          spenderAddress: reviewed.spenderAddress,
          networkName: reviewed.network.networkName,
          tokenRealm: token.pkgPath,
          fee: fee.selectorProps,
        },
        symbol: token.symbol,
        tokenLocalIcon: token.localIcon,
        tokenImageUrl: token.imageUrl,
      });
    }
    else {
      const { token } = reviewed;
      const fees = addAmount(parseCoin(fee.fee.gasFee)?.amount ?? '0', estimate.storageDeposit ?? '0');
      // A total only makes sense when the amount and the fee are the same coin.
      const total = token.denom === reviewed.network.feeToken.denom ? addAmount(reviewed.amount, fees) : undefined;
      const recipientName = reviewed.recipientName
        ?? accountService.getAccounts().find(item => accountService.getAddress(item, reviewed.network) === reviewed.toAddress)?.name;

      content = toTransferReview({
        review: {
          amountLabel: `${formatTokenAmount(reviewed.amount, token.decimals)} ${token.symbol}`,
          amountFiatLabel: PriceService.fiatLabel(reviewed.amount, token, prices.data),
          recipientName,
          recipientAddress: reviewed.toAddress,
          networkName: reviewed.network.networkName,
          tokenRealm: token.pkgPath,
          totalLabel: total === undefined ? undefined : `${formatTokenAmount(total, token.decimals)} ${token.symbol}`,
          totalFiatLabel: total === undefined ? undefined : PriceService.fiatLabel(total, token, prices.data),
          fee: fee.selectorProps,
        },
        symbol: token.symbol,
        tokenLocalIcon: token.localIcon,
        tokenImageUrl: token.imageUrl,
      });
    }

    review = {
      review: content,
      error,
      confirming,
      onConfirm: (): void => { void confirm(); },
      onClose: (): void => {
        if (!sendingRef.current) {
          invalidate();
        }
      },
    };
  }

  return { review, activeId: prepared?.draft.id, open, invalidate };
};
