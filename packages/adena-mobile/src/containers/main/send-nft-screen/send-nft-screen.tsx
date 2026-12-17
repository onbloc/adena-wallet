import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import React, { ReactElement, useCallback, useEffect, useRef, useState } from 'react';

import { SendNftPage } from '../../../components/pages';
import { toErrorMessage } from '../../../core/error-message';
import { TransactionPendingError } from '../../../core/errors';
import { useContainer } from '../../../di/container-provider';
import { Account } from '../../../domain/account';
import { FeeEstimate, storageDepositOf } from '../../../domain/fee';
import { Network } from '../../../domain/network';
import { TransactionDraft } from '../../../domain/transaction';
import { useFeeSelection } from '../../../hooks/use-fee-selection';
import { PREVIOUS_CONFIRMED_MESSAGE, usePendingBroadcast } from '../../../hooks/use-pending-broadcast';
import { SelectionChangedError, useSelectionGuard } from '../../../hooks/use-selection-guard';
import { useSendDraftPin } from '../../../hooks/use-send-draft-pin';
import { useTransactionAuth } from '../../../hooks/use-transaction-auth';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { useWhenOnTop } from '../../../hooks/use-when-on-top';
import { MainStackParamList } from '../../../navigation/types';
import { useNftTokenUriQuery } from '../../../queries/nft.queries';
import { queryKeys } from '../../../queries/query-keys';
import { ReplacementTarget } from '../../../services/transaction.service';
import { useToastStore } from '../../../stores/toast.store';
import { compareAmount, formatTokenAmount } from '../../../utils/amount';

// Everything the review shows and the broadcast signs, captured when the fee was estimated.
interface PreparedNftTransfer {
  account: Account;
  network: Network;
  toAddress: string;
  draft: TransactionDraft;
  estimate: FeeEstimate;
  // The unconfirmed records this review replaces; the send is refused if they changed since.
  replacement?: ReplacementTarget;
}

export const SendNftScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'SendNft'>): ReactElement => {
  const whenOnTop = useWhenOnTop(navigation, route.key);
  const { collection, item, origin, scannedAddress } = route.params;
  const { nftService, transactionService, accountService, addressBookService, chainRegistry } = useContainer();
  const { account, accounts, network } = useWalletSnapshot();
  const queryClient = useQueryClient();
  const showToast = useToastStore(state => state.show);
  // Pinned to the selection the NFT was listed for, so a remount (e.g. after the view-only gate) under another
  // selection cancels instead of carrying the NFT over; realm paths repeat across Gno networks.
  const draftPin = useSendDraftPin(navigation, route.key, network, account, origin);
  const leaveFlow = draftPin.leave;
  const image = useNftTokenUriQuery(network, item.packagePath, item.nftId, collection.supportsTokenUri);
  const [recipient, setRecipient] = useState('');
  const [prepared, setPrepared] = useState<PreparedNftTransfer | null>(null);
  // Bound to this review: a biometric result for one that closed meanwhile does not send.
  const withTransactionAuth = useTransactionAuth(prepared);
  const [appliedScan, setAppliedScan] = useState<string>();
  const sendingRef = useRef(false);
  // Set once the confirmed send reaches signing and broadcasting; an error before that sent nothing.
  const signingRef = useRef(false);
  // Set once the NFT is on chain; the draft is done, so a later switch is no cancel.
  const committedRef = useRef(false);
  // Hash → recipient of each tx this screen broadcast and still waits for; a replacement shares its record
  // with the tx it replaced.
  const submittedRef = useRef(new Map<string, string>());
  // Recipient of the latest send, set before it is broadcast: a reused hash keeps its old place in the map,
  // and the earlier tx can settle while the latest response is still in flight.
  const latestRecipientRef = useRef<string | null>(null);
  const feeSelection = useFeeSelection(prepared?.estimate ?? null, prepared?.network ?? network);

  const trimmed = recipient.trim();
  const ownAddress = account ? accountService.getAddress(account, network) : '';
  // Canonical lowercase form, so `G1…` input cannot slip past the self-send check and is what gets signed.
  const toAddress = trimmed ? chainRegistry.forNetwork(network).normalizeAddress(trimmed, network) : null;
  const isSelf = toAddress !== null && toAddress === ownAddress;
  const valid = toAddress !== null && !isSelf;
  const suggestions = [
    ...addressBookService.getEntriesFor(network).map(entry => ({ key: entry.id, label: entry.name, address: entry.address })),
    ...accounts.filter(item2 => item2.id !== account?.id).map(other => ({ key: other.id, label: other.name, address: accountService.getAddress(other, network) })),
  ].filter(entry => !trimmed || entry.address.includes(trimmed.toLowerCase()) || entry.label.toLowerCase().includes(trimmed.toLowerCase()));

  // Results are applied through per-call callbacks, which reset() detaches, so an edit discards an in-flight estimate.
  const prepare = useMutation({
    // `replacement` is taken when Review is pressed, so preparing it cannot pick up records that changed meanwhile.
    mutationFn: async (replacement?: ReplacementTarget): Promise<PreparedNftTransfer> => {
      if (!account || !toAddress || !valid) {
        throw new Error('Enter a valid recipient');
      }

      if (draftPin.isAbandoned()) {
        throw new SelectionChangedError();
      }

      const draft = nftService.createTransferDraft(account, network, item, toAddress);
      const estimate = await transactionService.estimateFee(draft, account, network);

      return { account, network, toAddress, draft, estimate, replacement: transactionService.verifyReplacement(replacement, account, network) };
    },
  });

  const resetPrepare = prepare.reset;

  const invalidateNfts = useCallback((): void => {
    queryClient.invalidateQueries({ queryKey: [...queryKeys.all, 'nft-collections'] });
    queryClient.invalidateQueries({ queryKey: [...queryKeys.all, 'nft-items'] });
  }, [queryClient]);

  const isAbandoned = draftPin.isAbandoned;
  // Hash already reported sent: the poll and a late committed response can both finish the same tx.
  const completedHashRef = useRef<string | null>(null);

  const handleCommitted = useCallback((hash: string): void => {
    if (completedHashRef.current === hash) {
      return;
    }

    completedHashRef.current = hash;
    invalidateNfts();
    queryClient.invalidateQueries({ queryKey: queryKeys.balances() });
    showToast('NFT sent', 'success');
    setPrepared(null);
    committedRef.current = true;

    // An abandoned draft closes to the wallet home like its cancel, replacing a cancel still waiting to leave.
    if (isAbandoned()) {
      leaveFlow('sent');
    }
    else {
      whenOnTop(() => navigation.popToTop());
    }
  }, [invalidateNfts, isAbandoned, leaveFlow, navigation, queryClient, showToast, whenOnTop]);

  // Only a tx to the latest reviewed recipient finishes the transfer; an earlier one to another recipient,
  // or one this screen did not send, is reported as the previous tx.
  const handlePolledCommit = useCallback((hash: string): void => {
    const recipient = submittedRef.current.get(hash);
    const sent = recipient !== undefined && recipient === latestRecipientRef.current;

    submittedRef.current.clear();

    if (sent) {
      handleCommitted(hash);
      return;
    }

    invalidateNfts();
    showToast(PREVIOUS_CONFIRMED_MESSAGE, 'success');
  }, [handleCommitted, invalidateNfts, showToast]);

  const handlePendingSettled = useCallback((): void => submittedRef.current.clear(), []);

  const pendingBroadcast = usePendingBroadcast(account, network, handlePolledCommit, handlePendingSettled);

  // A switched network or account drops the review and the draft; one being sent is left to the check before
  // signing, and the flow closes once it settles.
  const selection = useSelectionGuard(network, account, () => {
    prepare.reset();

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

      // The storage deposit is paid in the fee token on top of the fee, as for token sends.
      await transactionService.assertSufficientFunds(draft, prepared.account, prepared.network, undefined, storageDepositOf(prepared.estimate));
      const { toAddress } = prepared;

      signingRef.current = true;
      latestRecipientRef.current = toAddress;
      return transactionService.signAndBroadcast(draft, prepared.account, prepared.network, {
        replacePending: prepared.replacement,
        beforeSign: assertSendable,
        // Registered once journaled, before the broadcast: the poll can settle it before the response arrives.
        onSigned: (hash) => {
          submittedRef.current.set(hash, toAddress);
          pendingBroadcast.claim(hash, prepared.account, prepared.network);
        },
      });
    },
  });

  const handleChangeRecipient = (value: string): void => {
    setRecipient(value);
    prepare.reset();
  };

  const handleScanRecipient = (): void => navigation.navigate('QrScanner', { returnKey: route.key });

  // The scanner writes its result onto this route; apply it once, then clear it so a repeat scan applies again.
  if (scannedAddress !== appliedScan) {
    setAppliedScan(scannedAddress);

    if (scannedAddress) {
      setRecipient(scannedAddress);
    }
  }

  useEffect(() => {
    if (scannedAddress) {
      resetPrepare();
      navigation.setParams({ scannedAddress: undefined });
    }
  }, [navigation, resetPrepare, scannedAddress]);

  useEffect(() => {
    if (draftPin.abandoned && !sendingRef.current && !committedRef.current) {
      leaveFlow('canceled');
    }
  }, [draftPin.abandoned, leaveFlow]);

  const handleReview = (): void => {
    if (!pendingBroadcast.canSend || draftPin.abandoned) {
      return;
    }

    prepare.mutate(pendingBroadcast.replacement, {
      onSuccess: (result) => {
        if (draftPin.isAbandoned()) {
          return;
        }

        feeSelection.reset();
        setPrepared(result);
      },
    });
  };

  // isPending reaches the button a tick after mutate(); the ref blocks a second tap in between.
  const handleConfirm = (): void => {
    if (sendingRef.current || !prepared) {
      return;
    }

    const { account: sender, network: sentNetwork, toAddress: sentTo } = prepared;

    sendingRef.current = true;
    signingRef.current = false;
    withTransactionAuth(() => send.mutateAsync())
      .then((result) => {
        draftPin.markSent();

        if (result.committed) {
          handleCommitted(result.hash);
          return;
        }

        // Only accepted into the mempool: wait for it like an unknown outcome.
        submittedRef.current.set(result.hash, sentTo);
        pendingBroadcast.trackSubmitted(result, sender, sentNetwork);
        send.reset();
        setPrepared(null);

        if (draftPin.isAbandoned()) {
          draftPin.leave('sent');
        }
      }, (error) => {
        // Unknown outcome: close the review so the same draft cannot be confirmed again; a review of a
        // network or account that is no longer selected closes too.
        const tracked = pendingBroadcast.track(error, sender, sentNetwork);

        if (tracked) {
          submittedRef.current.set((error as TransactionPendingError).hash, sentTo);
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

  const deposit = prepared?.estimate.storageDeposit ?? '0';
  const feeToken = prepared?.network.feeToken;
  const storageDeposit = prepared?.estimate.storageDepositUnknown
    ? 'Not estimated'
    : feeToken && compareAmount(deposit, '0') > 0 ? `${formatTokenAmount(deposit, feeToken.decimals)} ${feeToken.symbol}` : undefined;

  return (
    <SendNftPage
      title={`${item.name} #${item.nftId}`}
      collectionName={collection.name}
      imageUri={image.data}
      recipient={recipient}
      onChangeRecipient={handleChangeRecipient}
      onScanRecipient={handleScanRecipient}
      recipientError={trimmed && !valid ? (isSelf ? 'This is your current account.' : `Enter a valid ${network.chainName} address.`) : undefined}
      suggestions={valid ? [] : suggestions}
      onSelectSuggestion={handleChangeRecipient}
      canReview={valid && pendingBroadcast.canSend && !draftPin.abandoned}
      preparing={prepare.isPending}
      prepareError={prepare.error ? toErrorMessage(prepare.error) : undefined}
      notice={pendingBroadcast.notice}
      onReview={handleReview}
      review={{
        visible: Boolean(prepared),
        rows: [
          { label: 'To', value: prepared?.toAddress ?? '', multiline: true },
          { label: 'Network', value: prepared?.network.networkName ?? network.networkName },
          ...(storageDeposit ? [{ label: 'Storage deposit', value: storageDeposit }] : []),
        ],
        fee: feeSelection.selectorProps,
        error: send.error ? toErrorMessage(send.error) : undefined,
        confirming: send.isPending,
        onConfirm: handleConfirm,
        onClose: handleCloseReview,
      }}
      onBack={navigation.goBack}
    />
  );
};
