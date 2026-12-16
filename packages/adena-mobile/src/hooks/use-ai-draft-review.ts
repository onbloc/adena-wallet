import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { toActionReview, toApprovalReview, toTransferReview, TransactionReview, TransactionReviewSheetProps } from '../components/molecules';
import { toErrorMessage } from '../core/error-message';
import { isAppError, TransactionPendingError } from '../core/errors';
import { useContainer } from '../di/container-provider';
import { Account, accountIdentity, isWatchAccount } from '../domain/account';
import { AiDraft, AiDraftOutcome } from '../domain/ai';
import { FeeEstimate } from '../domain/fee';
import { Network } from '../domain/network';
import { Token } from '../domain/token';
import { queryKeys } from '../queries/query-keys';
import { useTokenPricesQuery } from '../queries/token.queries';
import { PendingBroadcastOutcome } from '../repositories/pending-broadcast.repository';
import { getNativeTokenFor } from '../resources';
import { PROPOSAL_EXPIRED_MESSAGE } from '../services/ai-wallet.service';
import { PriceService } from '../services/price.service';
import { useToastStore } from '../stores/toast.store';
import { addAmount, compareAmount, formatTokenAmount, parseCoin } from '../utils/amount';
import { useFeeSelection } from './use-fee-selection';
import { REPLACEABLE_NOTICE, usePendingBroadcast } from './use-pending-broadcast';

const STATUS_CHANGED_NOTICE = 'The status of your previous transaction changed while you were reviewing. ';
const REPLACED_MESSAGE = 'A different transaction of yours was confirmed instead, so this one was not sent.';
const SETTLED_MESSAGES = {
  failed: 'The transaction failed on chain.',
  not_included: 'The transaction was not included. Ask the assistant again if you still want it.',
};

// What the transaction spends besides the fee: a transfer's amount, or the native coins an action wraps itself.
const spentBy = (reviewed: AiDraft): { token: Token; amount: string } | undefined => {
  if (reviewed.kind === 'transfer') {
    return { token: reviewed.token, amount: reviewed.amount };
  }

  return reviewed.kind === 'action' && compareAmount(reviewed.nativeSend, '0') > 0
    ? { token: getNativeTokenFor(reviewed.network), amount: reviewed.nativeSend }
    : undefined;
};

interface ReviewState {
  draft: AiDraft;
  estimate: FeeEstimate;
  replacesPending: boolean;
  notice?: string;
}

export type AiDraftSettled = (id: string, outcome: AiDraftOutcome, message?: string) => void;

// Reviews and signs what the assistant prepared: a transfer, an approval or an order/liquidity action, through the app's own signing.
export const useAiDraftReview = (
  account: Account | null,
  network: Network,
  onSettled: AiDraftSettled,
): { review?: TransactionReviewSheetProps; open: (draft: AiDraft) => Promise<void>; invalidate: (id?: string) => boolean } => {
  const { transactionService, accountService, networkService, keyringSession, pendingBroadcastRepository } = useContainer();
  const queryClient = useQueryClient();
  const toast = useToastStore(state => state.show);
  const [prepared, setPrepared] = useState<ReviewState>();
  const [error, setError] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const operationRef = useRef(0);
  const sendingRef = useRef(false);
  const reviewingRef = useRef<string>(undefined);
  const broadcastingRef = useRef<string>(undefined);
  const [subscriptions] = useState(() => new Set<() => void>());
  const onSettledRef = useRef(onSettled);
  const liveRef = useRef(true);
  const fee = useFeeSelection(prepared?.estimate ?? null, prepared?.draft.network ?? network);
  const prices = useTokenPricesQuery(prepared?.draft.network ?? network, prepared?.draft.kind === 'transfer' ? [prepared.draft.token] : []);
  const committed = useCallback((): void => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.balances() });
    void queryClient.invalidateQueries({ queryKey: [...queryKeys.all, 'activities'] });
    toast('Transaction confirmed', 'success');
  }, [queryClient, toast]);
  const pending = usePendingBroadcast(account, network, () => toast('Transaction confirmed', 'success'));

  const assertScope = (reviewed: AiDraft): void => {
    const selected = accountService.getCurrentAccount();
    const current = networkService.getCurrentNetwork();

    if (!liveRef.current || !keyringSession.isUnlocked() || AppState.currentState === 'background'
      || selected?.id !== reviewed.account.id || isWatchAccount(selected) || accountIdentity(selected) !== accountIdentity(reviewed.account)
      || current.id !== reviewed.network.id || current.chainId !== reviewed.network.chainId
      || current.rpcUrl !== reviewed.network.rpcUrl) {
      throw new Error('Wallet context changed. Prepare the transaction again.');
    }

    // Balances and token lists move: a proposal is only good for a few minutes.
    if (reviewed.expiresAt <= Date.now()) {
      throw new Error(PROPOSAL_EXPIRED_MESSAGE);
    }
  };

  const invalidate = useCallback((id?: string): boolean => {
    if (!id || reviewingRef.current === id) {
      operationRef.current++;
      reviewingRef.current = undefined;
      setPrepared(undefined);
      setError(undefined);
    }

    return !id || broadcastingRef.current !== id;
  }, []);

  useEffect(() => {
    onSettledRef.current = onSettled;
  }, [onSettled]);

  useEffect(() => {
    liveRef.current = true;

    return (): void => {
      liveRef.current = false;
      subscriptions.forEach(stop => stop());
    };
  }, [subscriptions]);

  const open = async (reviewed: AiDraft): Promise<void> => {
    if (sendingRef.current) {
      return;
    }

    assertScope(reviewed);

    if (!pending.canSend) {
      throw new Error(pending.notice ?? 'A previous transaction is not confirmed yet.');
    }

    const token = ++operationRef.current;

    reviewingRef.current = reviewed.id;
    setPrepared(undefined);
    setError(undefined);
    const estimate = await transactionService.estimateFee(reviewed.draft, reviewed.account, reviewed.network, {
      signing: false,
      requireSimulation: reviewed.kind === 'action',
    });

    if (!liveRef.current || token !== operationRef.current) {
      return;
    }

    assertScope(reviewed);
    fee.reset();
    setPrepared({ draft: reviewed, estimate, replacesPending: pending.replacesPending, notice: pending.replacesPending ? REPLACEABLE_NOTICE : undefined });
  };

  const confirm = async (): Promise<void> => {
    if (sendingRef.current || !prepared || !fee.fee || fee.fee.tooLow) {
      return;
    }

    const { draft: reviewed, estimate, replacesPending } = prepared;
    const token = operationRef.current;
    let signedHash: string | undefined;
    let settlement: PendingBroadcastOutcome | undefined;
    let reportedPending = false;
    let stopWatching: (() => void) | undefined;

    const reportSettlement = (outcome: PendingBroadcastOutcome): void => {
      if (outcome.status === 'not_included') {
        onSettledRef.current(reviewed.id, 'dismissed', SETTLED_MESSAGES.not_included);
      }
      else if (outcome.hash.toLowerCase() !== signedHash?.toLowerCase()) {
        onSettledRef.current(reviewed.id, 'dismissed', outcome.status === 'committed' ? REPLACED_MESSAGE : SETTLED_MESSAGES.not_included);
      }
      else if (outcome.status === 'committed') {
        onSettledRef.current(reviewed.id, 'sent');
      }
      else {
        onSettledRef.current(reviewed.id, 'dismissed', SETTLED_MESSAGES.failed);
      }
    };

    const watch = (hash: string): void => {
      if (signedHash) {
        return;
      }

      signedHash = hash;

      if (!liveRef.current) {
        return;
      }

      const normalized = hash.toLowerCase();
      const unsubscribe = pendingBroadcastRepository.subscribeSettlements((record, outcome) => {
        if (record.accountId !== reviewed.account.id || record.chainId !== reviewed.network.chainId
          || !record.hashes.some(item => item.toLowerCase() === normalized)) {
          return;
        }

        // Reconciliation may finish before this broadcast's response arrives. Don't publish
        // a later submitted/unknown result over the terminal status or re-journal that hash.
        settlement = outcome;
        stopWatching?.();

        if (reportedPending) {
          reportSettlement(outcome);
        }
      });

      const stop = (): void => {
        unsubscribe();
        subscriptions.delete(stop);
      };

      stopWatching = stop;
      subscriptions.add(stop);
    };

    sendingRef.current = true;
    setConfirming(true);
    setError(undefined);

    try {
      assertScope(reviewed);

      if (!pending.canSend) {
        throw new Error(pending.notice ?? 'A previous transaction is not confirmed yet.');
      }

      // What the user agreed to included whether this send replaces another; if that changed, they agree again.
      if (pending.replacesPending !== replacesPending) {
        setPrepared(current => current && {
          ...current,
          replacesPending: pending.replacesPending,
          notice: `${STATUS_CHANGED_NOTICE}${pending.replacesPending ? REPLACEABLE_NOTICE : 'This transaction no longer replaces it.'} Confirm again to send.`,
        });
        return;
      }

      const draft = { ...reviewed.draft, fee: { gasWanted: fee.fee.gasWanted, gasFee: fee.fee.gasFee } };

      await transactionService.assertSufficientFunds(
        draft,
        reviewed.account,
        reviewed.network,
        spentBy(reviewed),
        estimate.storageDeposit,
      );

      if (token !== operationRef.current) {
        return;
      }

      assertScope(reviewed);

      broadcastingRef.current = reviewed.id;
      const result = await transactionService.signAndBroadcast(draft, reviewed.account, reviewed.network, {
        replacePending: replacesPending,
        onSigned: (hash): void => {
          if (token !== operationRef.current) {
            throw new Error('Wallet context changed. Prepare the transaction again.');
          }

          assertScope(reviewed);
          watch(hash);
        },
      });

      if (result.committed) {
        committed();
        onSettledRef.current(reviewed.id, 'sent');
      }
      else if (settlement) {
        reportSettlement(settlement);
      }
      else {
        const hash = signedHash ?? result.hash;

        watch(hash);
        pending.trackSubmitted(hash === result.hash ? result : { ...result, hash }, reviewed.account, reviewed.network);
        reportedPending = true;
        onSettledRef.current(reviewed.id, 'submitted', 'Submitted. Confirmation is pending.');
      }

      if (liveRef.current) {
        invalidate(reviewed.id);
      }
    }
    catch (failure) {
      // A node's explicit rejection is a failure. Only a send whose outcome is unknown is left to be confirmed.
      const unknownHash = failure instanceof TransactionPendingError ? signedHash ?? failure.hash : !isAppError(failure) ? signedHash : undefined;

      if (settlement) {
        reportSettlement(settlement);
      }
      else if (unknownHash) {
        watch(unknownHash);
        pending.track(failure instanceof TransactionPendingError && failure.hash === unknownHash
          ? failure
          : new TransactionPendingError(unknownHash), reviewed.account, reviewed.network);
        reportedPending = true;
        onSettledRef.current(reviewed.id, 'unconfirmed', 'Outcome not confirmed. Check Activity before sending again.');
      }
      else {
        if (token === operationRef.current && liveRef.current) {
          setError(toErrorMessage(failure));
        }
        else if (broadcastingRef.current === reviewed.id) {
          onSettledRef.current(reviewed.id, 'dismissed', signedHash ? toErrorMessage(failure) : undefined);
        }

        return;
      }

      if (liveRef.current) {
        invalidate(reviewed.id);
      }
    }
    finally {
      if (!reportedPending) {
        stopWatching?.();
      }

      sendingRef.current = false;
      broadcastingRef.current = undefined;

      if (liveRef.current) {
        setConfirming(false);
      }
    }
  };

  let review: TransactionReviewSheetProps | undefined;

  if (prepared && fee.fee) {
    const { draft: reviewed, estimate } = prepared;
    const { feeToken } = reviewed.network;
    const deposit = estimate.storageDeposit ?? '0';
    const storageDeposit = compareAmount(deposit, '0') > 0 ? `${formatTokenAmount(deposit, feeToken.decimals)} ${feeToken.symbol}` : undefined;
    let content: TransactionReview;

    if (reviewed.kind === 'approval') {
      const { token } = reviewed;

      content = toApprovalReview({
        amountLabel: `${formatTokenAmount(reviewed.amount, token.decimals)} ${token.symbol}`,
        amountValue: formatTokenAmount(reviewed.amount, token.decimals),
        symbol: token.symbol,
        spenderName: reviewed.spenderName
          ?? accountService.getAccounts().find(item => accountService.getAddress(item, reviewed.network) === reviewed.spenderAddress)?.name,
        spenderAddress: reviewed.spenderAddress,
        fromName: reviewed.account.name,
        networkName: reviewed.network.networkName,
        tokenRealm: token.pkgPath,
        storageDeposit,
        fee: fee.selectorProps,
      });
    }
    else if (reviewed.kind === 'action') {
      content = toActionReview({
        title: reviewed.title,
        rows: reviewed.rows,
        steps: reviewed.steps,
        notices: reviewed.notices,
        nativeSend: compareAmount(reviewed.nativeSend, '0') > 0 ? `${formatTokenAmount(reviewed.nativeSend, feeToken.decimals)} ${feeToken.symbol}` : undefined,
        fromName: reviewed.account.name,
        networkName: reviewed.network.networkName,
        storageDeposit,
        fee: fee.selectorProps,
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
        amountLabel: `${formatTokenAmount(reviewed.amount, token.decimals)} ${token.symbol}`,
        amountValue: formatTokenAmount(reviewed.amount, token.decimals),
        symbol: token.symbol,
        amountFiatLabel: PriceService.fiatLabel(reviewed.amount, token, prices.data),
        recipientName,
        recipientAddress: reviewed.toAddress,
        fromName: reviewed.account.name,
        networkName: reviewed.network.networkName,
        tokenRealm: token.pkgPath,
        totalLabel: total === undefined ? undefined : `${formatTokenAmount(total, token.decimals)} ${token.symbol}`,
        totalFiatLabel: total === undefined ? undefined : PriceService.fiatLabel(total, token, prices.data),
        storageDeposit,
        fee: fee.selectorProps,
      });
    }

    review = {
      review: { ...content, notice: prepared.notice },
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

  return { review, open, invalidate };
};
