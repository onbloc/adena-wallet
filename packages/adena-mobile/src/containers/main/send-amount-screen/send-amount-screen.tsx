import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { InfiniteData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { applyKeypadKey, KeypadKey } from '../../../components/molecules';
import { SendAmountPage, TransferReview } from '../../../components/pages';
import { toErrorMessage } from '../../../core/error-message';
import { AppErrorCode, isAppError, TransactionPendingError } from '../../../core/errors';
import { useContainer } from '../../../di/container-provider';
import { Account } from '../../../domain/account';
import { Activity, ActivityFilterKind } from '../../../domain/activity';
import { computeFee, DEFAULT_FEE_SELECTION, FeeEstimate, FeeTier, pickFeeTier, storageDepositOf } from '../../../domain/fee';
import { Network } from '../../../domain/network';
import { Page } from '../../../domain/nft';
import { Token, tokenPriceKey } from '../../../domain/token';
import { TransactionDraft } from '../../../domain/transaction';
import { useFeeSelection } from '../../../hooks/use-fee-selection';
import { usePendingBroadcast } from '../../../hooks/use-pending-broadcast';
import { SelectionChangedError, useSelectionGuard } from '../../../hooks/use-selection-guard';
import { useSendDraftPin } from '../../../hooks/use-send-draft-pin';
import { useTransactionAuth } from '../../../hooks/use-transaction-auth';
import { useWalletAssets } from '../../../hooks/use-wallet-assets';
import { MainStackParamList } from '../../../navigation/types';
import { activityNetworkLabel, previousTransfersLabel } from '../../../presenters/activity.presenter';
import { toAssetView } from '../../../presenters/asset.presenter';
import { NO_ID_KEY, queryKeys } from '../../../queries/query-keys';
import { useTokenBalancesQuery, useTokenPricesQuery } from '../../../queries/token.queries';
import { parseRegistryKey } from '../../../repositories/chain/gno/gno-token-key';
import { PriceService } from '../../../services/price.service';
import { ReplacementTarget } from '../../../services/transaction.service';
import { useToastStore } from '../../../stores/toast.store';
import { formatAddress } from '../../../utils/address';
import { addAmount, compareAmount, formatTokenAmount, isPositiveAmount, parseCoin, toBaseUnit, toDisplayAmount } from '../../../utils/amount';
import { formatUSD } from '../../../utils/price';

// Everything the review shows and the broadcast signs, captured when the fee was estimated.
interface PreparedTransfer {
  account: Account;
  network: Network;
  token: Token;
  toAddress: string;
  amount: string;
  memo: string;
  draft: TransactionDraft;
  estimate: FeeEstimate;
  // Tier the static review fee uses.
  feeTier: FeeTier;
  // The unconfirmed records this review replaces; the send is refused if they changed since.
  replacement?: ReplacementTarget;
}

// Total fee in the fee token's smallest unit: the gas fee plus any Gno storage deposit.
const totalFee = (gasFee: string, storageDeposit?: string): string => addAmount(parseCoin(gasFee)?.amount ?? '0', storageDeposit ?? '0');

// What the transfer calls is the registry key in the id; pkgPath comes from the account API and may differ.
const tokenIdentityOf = (token: Token): string => (parseRegistryKey(token.id) ? token.id : token.pkgPath ?? token.id);

// What the latest broadcast sent: the toast text, the hash once known, and who it went to.
interface SentTransfer {
  label: string;
  hash?: string;
  recipient: string;
  network: Network;
  // Set once the recipient is in Recent, so a later commit of the same hash does not move it up again.
  remembered?: boolean;
}

export const SendAmountScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'SendAmount'>): ReactElement => {
  const { toAddress } = route.params;
  const { transactionService, accountService, addressBookService, recentRecipientService } = useContainer();
  const wallet = useWalletAssets();
  const { account, network } = wallet;
  const queryClient = useQueryClient();
  const showToast = useToastStore(state => state.show);
  // Asset, recipient and amount were entered for this network and account; another selection ends the send.
  const draftPin = useSendDraftPin(navigation, route.key, network, account);
  const leaveFlow = draftPin.leave;

  const requestedTokenId = route.params.tokenId;
  const [tokenId, setTokenId] = useState(requestedTokenId ?? network.nativeToken.id);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [memoVisible, setMemoVisible] = useState(false);
  const [memo, setMemo] = useState('');
  const [amount, setAmount] = useState('');
  const [prepared, setPrepared] = useState<PreparedTransfer | null>(null);
  // Bound to this review: a biometric result for one that closed meanwhile does not send.
  const withTransactionAuth = useTransactionAuth(prepared);
  const sendingRef = useRef(false);
  // Set once the confirmed send reaches signing and broadcasting; an error before that sent nothing.
  const signingRef = useRef(false);
  // Set while the full-page review is open; a back gesture then closes the review instead of the screen.
  const reviewingRef = useRef(false);
  // What the latest broadcast sent, for the banner once it confirms (possibly after the review closed).
  // The banner names the transfer only when the committed hash is the one this send broadcast.
  const sentRef = useRef<SentTransfer | null>(null);
  // Every send this screen broadcast, by hash: an earlier one may still commit after a later one replaced it or failed.
  const sentByHashRef = useRef(new Map<string, SentTransfer>());
  const feeSelection = useFeeSelection(prepared?.estimate ?? null, prepared?.network ?? network);
  const listedAsset = wallet.assets.find(item => item.token.id === tokenId);
  // A token hidden in Manage tokens stays sendable when a send was started for it; the picker still lists visible tokens only.
  const hiddenTokens = useMemo(() => {
    const hidden = listedAsset ? undefined : wallet.allTokens.find(item => item.id === tokenId && !item.visible && item.networkId === network.id);

    return hidden ? [hidden] : [];
  }, [listedAsset, network.id, tokenId, wallet.allTokens]);
  const hiddenBalances = useTokenBalancesQuery(account, network, hiddenTokens);
  const hiddenPrices = useTokenPricesQuery(network, hiddenTokens);
  const prices = useMemo(() => (hiddenPrices.data ? { ...wallet.prices, ...hiddenPrices.data } : wallet.prices), [hiddenPrices.data, wallet.prices]);

  const fiatOf = useCallback((value: string, of: Pick<Token, 'id' | 'networkId' | 'decimals'>): string | undefined => {
    const usd = PriceService.valueOf(value, of, prices?.[tokenPriceKey(of.id, of.networkId)]);

    return usd === null ? undefined : formatUSD(usd);
  }, [prices]);

  // USD when the fee token is priced, otherwise the fee token amount.
  const feeLabelOf = useCallback((amount: string, feeNetwork: Network): string => (
    fiatOf(amount, { ...feeNetwork.feeToken, networkId: feeNetwork.id }) ?? `${formatTokenAmount(amount, feeNetwork.feeToken.decimals)} ${feeNetwork.feeToken.symbol}`
  ), [fiatOf]);

  const hiddenAsset = hiddenTokens[0]
    ? toAssetView(hiddenTokens[0], hiddenBalances.data?.[hiddenTokens[0].id], undefined, hiddenBalances.isPending)
    : undefined;
  // A requested token missing from the list is reported instead of silently sending the native coin.
  const asset = listedAsset ?? hiddenAsset
    ?? (tokenId === requestedTokenId ? undefined : wallet.assets.find(item => item.token.isNative));
  const tokenUnavailable = !asset && !wallet.loading && tokenId === requestedTokenId;
  const token = asset?.token;
  const decimals = token?.decimals ?? network.nativeToken.decimals;
  const balance = asset?.amount;
  const baseAmount = useMemo(() => (isPositiveAmount(amount) ? toBaseUnit(amount, decimals) : '0'), [amount, decimals]);
  const exceedsBalance = balance !== undefined && compareAmount(baseAmount, balance) > 0;
  const recipientNameOf = useCallback((address: string, of: Network): string | undefined => addressBookService.findByAddress(address)?.name
    ?? accountService.getAccounts().find(item => accountService.getAddress(item, of) === address)?.name, [addressBookService, accountService]);
  const recipientName = recipientNameOf(toAddress, network);

  // Read from the activity cache only, so opening Send never fetches history.
  const history = queryClient.getQueryData<InfiniteData<Page<Activity>>>(queryKeys.activities(network.id, account?.id ?? NO_ID_KEY, ActivityFilterKind.ALL));
  const recipientCaption = previousTransfersLabel(history?.pages, toAddress);

  const feePreview = useQuery({
    queryKey: queryKeys.transferFee(network.id, account?.id ?? NO_ID_KEY, token?.id ?? NO_ID_KEY, toAddress),
    queryFn: () => transactionService.estimateTransferFee({ account: account as Account, network, token: token as Token, toAddress }),
    // An abandoned draft's recipient is never estimated on the new network.
    enabled: Boolean(account && token) && !draftPin.abandoned,
    retry: false,
    staleTime: 60_000,
  });
  const previewFee = feePreview.data
    ? feeLabelOf(totalFee(computeFee(feePreview.data, DEFAULT_FEE_SELECTION).gasFee, feePreview.data.storageDeposit), network)
    : undefined;

  // Results are applied through per-call callbacks, which reset() detaches, so an edit discards an in-flight estimate.
  const prepare = useMutation({
    // `replacement` is taken when Review is pressed, so preparing it cannot pick up records that changed meanwhile.
    mutationFn: async (replacement?: ReplacementTarget): Promise<PreparedTransfer> => {
      if (!account || !token) {
        throw new Error('Select an account and token');
      }

      if (draftPin.isAbandoned()) {
        throw new SelectionChangedError();
      }

      const input = { account, network, token, toAddress, amount: baseAmount, memo };
      const { draft, token: verified } = await transactionService.prepareTransfer(input);
      const estimate = await transactionService.estimateFee(draft, account, network);
      // Only a shortfall rules a tier out; any other failure keeps the default, and Confirm checks the funds again.
      const feeTier = await pickFeeTier(estimate, fee => transactionService
        .assertSufficientFunds({ ...draft, fee: { gasWanted: fee.gasWanted, gasFee: fee.gasFee } }, account, network, { token: verified, amount: baseAmount }, storageDepositOf(estimate))
        .then(() => true, error => !isAppError(error, AppErrorCode.INSUFFICIENT_BALANCE)));

      // The review names the token as the chain does; the amount was entered with the same decimals.
      return { ...input, token: verified, draft, estimate, feeTier, replacement: transactionService.verifyReplacement(replacement, account, network) };
    },
  });

  // Native coin: MAX leaves room for the network fee and storage deposit (extension parity).
  const max = useMutation({
    mutationFn: async () => {
      if (!account || !token || balance === undefined) {
        throw new Error('Select an account and token');
      }

      const maxAmount = await transactionService.maxTransferAmount({ account, network, token, toAddress, balance });

      return compareAmount(maxAmount, '0') > 0 ? toDisplayAmount(maxAmount, token.decimals) : '';
    },
  });

  // Bookkeeping after the send: a failure here must never change the send's outcome.
  // Own wallets are listed under "Your wallets", so they never take a Recent slot.
  const rememberRecipient = useCallback((hash: string): void => {
    const sent = sentByHashRef.current.get(hash);

    if (!sent || sent.remembered) {
      return;
    }

    sent.remembered = true;

    try {
      if (!accountService.getAccounts().some(item => accountService.getAddress(item, sent.network) === sent.recipient)) {
        recentRecipientService.record(sent.network, sent.recipient);
      }
    }
    catch {
      // The recipient is just not remembered.
    }
  }, [accountService, recentRecipientService]);

  const handleCommitted = useCallback((hash: string): void => {
    const sent = sentRef.current;

    rememberRecipient(hash);
    queryClient.invalidateQueries({ queryKey: queryKeys.balances() });
    queryClient.invalidateQueries({ queryKey: [...queryKeys.all, 'activities'] });
    showToast(sent?.hash === hash ? sent.label : 'Transaction confirmed', 'success', { placement: 'top' });
    sentRef.current = null;
    reviewingRef.current = false;
    setPrepared(null);
    leaveFlow('sent', { tab: 'activity' });
  }, [leaveFlow, queryClient, rememberRecipient, showToast]);

  const pendingBroadcast = usePendingBroadcast(account, network, handleCommitted);

  // A switched network or account drops the review and the draft; one being sent is left to the check before
  // signing, and the flow closes once it settles.
  const selection = useSelectionGuard(network, account, () => {
    prepare.reset();
    max.reset();

    if (!sendingRef.current) {
      send.reset();
      setPrepared(null);
    }
  });

  const send = useMutation({
    mutationFn: async () => {
      if (!prepared || !feeSelection.fee) {
        throw new Error('Nothing to send');
      }

      // The latched pin also catches a switch that came back to the reviewed network.
      const assertSendable = (): void => {
        selection.assertCurrent(prepared);

        if (draftPin.isAbandoned()) {
          throw new SelectionChangedError();
        }
      };

      assertSendable();

      const draft = { ...prepared.draft, fee: { gasWanted: feeSelection.fee.gasWanted, gasFee: feeSelection.fee.gasFee } };
      const transfer = { token: prepared.token, amount: prepared.amount };

      await transactionService.assertSufficientFunds(draft, prepared.account, prepared.network, transfer, storageDepositOf(prepared.estimate));
      signingRef.current = true;
      return transactionService.signAndBroadcast(draft, prepared.account, prepared.network, {
        replacePending: prepared.replacement,
        beforeSign: assertSendable,
        onSigned: hash => pendingBroadcast.claim(hash, prepared.account, prepared.network),
      });
    },
  });

  const review: TransferReview | undefined = useMemo(() => {
    if (!prepared || !feeSelection.fee) {
      return undefined;
    }

    const { token: sent, amount: sentAmount, network: sentNetwork, toAddress: recipient } = prepared;
    // Follows the current list, not the one at Review time; the chain's copy of the token has no curated flag.
    const uncurated = !sent.isNative && !wallet.allTokens.some(item => item.id === sent.id && item.networkId === sentNetwork.id && item.listed);
    const fee = totalFee(feeSelection.fee.gasFee, prepared.estimate.storageDeposit);

    return {
      amountLabel: `${formatTokenAmount(sentAmount, sent.decimals)} ${sent.symbol}`,
      amountParts: { value: formatTokenAmount(sentAmount, sent.decimals), symbol: sent.symbol },
      amountFiatLabel: fiatOf(sentAmount, sent),
      networkLabel: activityNetworkLabel(sentNetwork),
      customChainId: sentNetwork.isCustom ? sentNetwork.chainId : undefined,
      tokenPath: uncurated ? tokenIdentityOf(sent) : undefined,
      recipientName: recipientNameOf(recipient, sentNetwork),
      recipientAddress: recipient,
      fromName: prepared.account.name,
      memo: prepared.memo,
      feeLabel: feeLabelOf(fee, sentNetwork),
      storageDepositUnknown: prepared.estimate.storageDepositUnknown,
      fee: feeSelection.selectorProps,
    };
  }, [feeSelection.fee, feeSelection.selectorProps, prepared, recipientNameOf, fiatOf, feeLabelOf, wallet.allTokens]);

  const reviewing = prepared !== null;

  useEffect(() => {
    if (draftPin.abandoned && !sendingRef.current) {
      leaveFlow('canceled');
    }
  }, [draftPin.abandoned, leaveFlow]);

  useEffect(() => {
    reviewingRef.current = reviewing;
    // The iOS swipe would pop the whole screen; the review's back arrow and Android back close the review instead.
    navigation.setOptions({ gestureEnabled: !reviewing });
  }, [navigation, reviewing]);

  const resetSend = send.reset;

  // Only GO_BACK (Android back) is intercepted; a native dismissal of the whole flow cannot be undone and passes.
  useEffect(() => navigation.addListener('beforeRemove', (event) => {
    if (!reviewingRef.current || event.data.action.type !== 'GO_BACK') {
      return;
    }

    event.preventDefault();

    if (!sendingRef.current) {
      resetSend();
      setPrepared(null);
    }
  }), [navigation, resetSend]);

  // Back to the recipient step; a send started elsewhere (e.g. a profile) opens that step in its place.
  const handleChangeRecipient = (): void => {
    const routes = navigation.getState().routes;
    const index = routes.findIndex(item => item.key === route.key);

    if (routes[index - 1]?.name === 'SendRecipient') {
      navigation.goBack();
    }
    else if (!reviewingRef.current) {
      navigation.replace('SendRecipient', requestedTokenId ? { tokenId: requestedTokenId } : undefined);
    }
  };

  const handleKeyPress = (key: KeypadKey): void => {
    prepare.reset();
    max.reset();
    setAmount(current => applyKeypadKey(current, key, decimals));
  };

  const handleMax = (): void => {
    if (draftPin.abandoned || balance === undefined) {
      return;
    }

    prepare.reset();
    max.mutate(undefined, { onSuccess: setAmount });
  };

  const handleReview = (): void => {
    if (!pendingBroadcast.canSend || draftPin.abandoned) {
      return;
    }

    prepare.mutate(pendingBroadcast.replacement, {
      onSuccess: (result) => {
        if (draftPin.isAbandoned()) {
          return;
        }

        feeSelection.reset(result.feeTier);
        setPrepared(result);
      },
    });
  };

  // isPending reaches the button a tick after mutate(); the ref blocks a second tap in between.
  const handleConfirm = (): void => {
    if (sendingRef.current || !prepared) {
      return;
    }

    const { account: sender, network: sentNetwork, toAddress: recipient } = prepared;

    const sent: SentTransfer = {
      label: `Sent ${formatTokenAmount(prepared.amount, prepared.token.decimals)} ${prepared.token.symbol} to ${recipientNameOf(recipient, sentNetwork) ?? formatAddress(recipient)}`,
      recipient,
      network: sentNetwork,
    };

    // A retry of the same draft at the same sequence has the same hash; its entry keeps whether it is already in Recent.
    const broadcastAs = (hash: string): void => {
      sent.hash = hash;

      if (!sentByHashRef.current.has(hash)) {
        sentByHashRef.current.set(hash, sent);
      }
    };

    sentRef.current = sent;
    sendingRef.current = true;
    signingRef.current = false;
    withTransactionAuth(() => send.mutateAsync())
      .then((result) => {
        broadcastAs(result.hash);
        draftPin.markSent();

        // A committed send is remembered by handleCommitted.
        if (result.committed) {
          handleCommitted(result.hash);
          return;
        }

        // Only accepted into the mempool: wait for it like an unknown outcome.
        rememberRecipient(result.hash);
        pendingBroadcast.trackSubmitted(result, sender, sentNetwork);
        send.reset();
        setPrepared(null);

        if (draftPin.isAbandoned()) {
          draftPin.leave('sent');
        }
      }, (error) => {
        if (error instanceof TransactionPendingError) {
          broadcastAs(error.hash);
        }

        // Unknown outcome: close the review so the same draft cannot be confirmed again; a review of a
        // network or account that is no longer selected closes too.
        const tracked = pendingBroadcast.track(error, sender, sentNetwork);

        if (tracked) {
          draftPin.markSent();
        }

        if (tracked || error instanceof SelectionChangedError || !selection.isCurrent(prepared)) {
          send.reset();
          setPrepared(null);
        }

        // Only a send stopped before signing is a cancel; a broadcast that failed (e.g. on chain) shows its error.
        if (draftPin.isAbandoned()) {
          const nothingSent = error instanceof SelectionChangedError || !signingRef.current;

          draftPin.leave(nothingSent ? 'canceled' : 'sent', { error: nothingSent || tracked ? undefined : toErrorMessage(error) });
        }
      })
      .finally(() => {
        sendingRef.current = false;
      });
  };

  const handleCloseReview = (): void => {
    send.reset();
    setPrepared(null);
  };

  const handleChangeMemo = (value: string): void => {
    prepare.reset();
    setMemo(value);
  };

  const handleOpenMemo = (): void => setMemoVisible(true);

  const handleCloseMemo = (): void => setMemoVisible(false);

  const handleOpenTokenPicker = (): void => setPickerVisible(true);

  const handleCloseTokenPicker = (): void => setPickerVisible(false);

  const handleSelectToken = (nextTokenId: string): void => {
    setTokenId(nextTokenId);
    setAmount('');
    prepare.reset();
    max.reset();
    setPickerVisible(false);
  };

  return (
    <SendAmountPage
      amount={amount}
      symbol={token?.symbol ?? network.nativeToken.symbol}
      tokenLocalIcon={token?.localIcon}
      tokenImageUrl={token?.imageUrl}
      fiatLabel={token ? fiatOf(baseAmount, token) : undefined}
      available={balance !== undefined ? formatTokenAmount(balance, decimals) : undefined}
      recipientAddress={toAddress}
      recipientLabel={recipientName ?? 'Recipient'}
      recipientCaption={recipientCaption}
      feeLabel={previewFee}
      onChangeRecipient={handleChangeRecipient}
      error={tokenUnavailable
        ? 'This token isn’t in your token list. Turn it on in Manage tokens or pick another token.'
        : exceedsBalance
          ? 'Insufficient balance'
          : prepare.error
            ? toErrorMessage(prepare.error)
            : max.error ? toErrorMessage(max.error) : undefined}
      notice={pendingBroadcast.notice}
      canReview={isPositiveAmount(amount) && !exceedsBalance && Boolean(token) && pendingBroadcast.canSend && !draftPin.abandoned}
      preparing={prepare.isPending || max.isPending}
      onKeyPress={handleKeyPress}
      onMax={handleMax}
      onReview={handleReview}
      onBack={navigation.goBack}
      review={review}
      confirming={send.isPending}
      reviewError={send.error ? toErrorMessage(send.error) : undefined}
      onConfirm={handleConfirm}
      onCloseReview={handleCloseReview}
      memo={memo}
      onChangeMemo={handleChangeMemo}
      memoSheetVisible={memoVisible}
      onOpenMemo={handleOpenMemo}
      onCloseMemo={handleCloseMemo}
      tokenOptions={wallet.assets.map(item => ({
        key: item.token.id,
        symbol: item.token.symbol,
        name: item.token.name,
        balanceLabel: item.quantityLabel,
        localIcon: item.token.localIcon,
        imageUrl: item.token.imageUrl,
        valueLabel: item.valueLabel,
        changeLabel: item.changeLabel,
        trend: item.trend,
      }))}
      tokenPickerVisible={pickerVisible}
      onOpenTokenPicker={handleOpenTokenPicker}
      onCloseTokenPicker={handleCloseTokenPicker}
      onSelectToken={handleSelectToken}
    />
  );
};
