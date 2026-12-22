import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';
import React, { ReactElement, useEffect, useEffectEvent, useState } from 'react';

import { ErrorBoundary } from '../../../app/error-boundary';
import { SheetPresentation } from '../../../components/molecules';
import { CONNECT_PERMISSIONS, DappRequestPage } from '../../../components/pages';
import { TransactionPendingError } from '../../../core/errors';
import { isLedgerError, LedgerErrorKind } from '../../../crypto/ledger/ledger-errors';
import { deliversPinnedOnly } from '../../../deeplink/answer-target';
import { openDappCallback } from '../../../deeplink/open-dapp-callback';
import { useContainer } from '../../../di/container-provider';
import { Activity, ActivityDirection, ActivityStatus, ActivityType } from '../../../domain/activity';
import { DappMethod, DappRequest, isDappTransactionRequest } from '../../../domain/dapp';
import { useDappRequestFlow } from '../../../hooks/use-dapp-request-flow';
import { useTransactionAuth } from '../../../hooks/use-transaction-auth';
import { MainStackParamList } from '../../../navigation/types';
import { queryKeys } from '../../../queries/query-keys';
import { isRelayCallbackUrl } from '../../../relay/relay-protocol';
import { useDappRequestStore } from '../../../stores/dapp-request.store';
import { useSessionStore } from '../../../stores/session.store';
import { useToastStore } from '../../../stores/toast.store';
import { parseCoin } from '../../../utils/amount';

type Props = NativeStackScreenProps<MainStackParamList, 'DappRequest'>;

// A committed dApp tx as Activity detail shows it, before the indexer has it.
const dappActivity = (tx: { hash: string; height?: string }, titles: string[], from: string, gasFee: string | undefined): Activity => {
  const fee = gasFee ? parseCoin(gasFee) : null;
  const height = Number(tx.height);

  return {
    hash: tx.hash,
    ...(height > 0 ? { height } : {}),
    type: titles.length > 1 ? ActivityType.MULTI_CONTRACT_CALL : ActivityType.CONTRACT_CALL,
    title: titles[0] ?? 'Transaction',
    ...(titles.length > 1 ? { extraInfo: `+${titles.length - 1}` } : {}),
    status: ActivityStatus.SUCCESS,
    direction: ActivityDirection.NONE,
    from,
    ...(fee ? { networkFee: { value: fee.amount, denom: fee.denom } } : {}),
    timestamp: new Date().toISOString(),
  };
};

const DappRequestContent = ({ navigation, route }: Props): ReactElement | null => {
  const { networkService, dappService, relayService } = useContainer();

  useSessionStore(state => state.revision);
  const bumpRevision = useSessionStore(state => state.bumpRevision);
  const queryClient = useQueryClient();
  const request = useDappRequestStore(state => state.active?.request ?? null);
  const { setActive, setInFlight } = useDappRequestStore.getState();
  const [switchDismissed, setSwitchDismissed] = useState(false);
  const flow = useDappRequestFlow(request, { allowCrossNetwork: false });
  // Bound to the request on screen: a biometric result for one replaced meanwhile does not sign.
  const withTransactionAuth = useTransactionAuth(request);
  const showToast = useToastStore(state => state.show);

  // Clearing the active request lets the next queued one be presented.
  const finish = async (callbackUrl: string | null, pinnedOnly = false, connected?: DappRequest): Promise<void> => {
    setActive(null);

    if (navigation.canGoBack()) {
      navigation.goBack();
    }

    const showConnected = (): void => showToast('Connected', 'success', { placement: 'top' });
    // The relay reports a failed pairing itself, so its notice comes after this one.
    const relayed = callbackUrl !== null && isRelayCallbackUrl(callbackUrl);

    if (connected && relayed) {
      showConnected();
    }

    const recipient = connected ? dappService.connectRecipientPackage(connected) : null;

    if (callbackUrl && !(await openDappCallback(callbackUrl, pinnedOnly, recipient))) {
      if (connected) {
        dappService.undoConnect(connected);
        bumpRevision();
      }

      showToast(connected
        ? 'Could not return the response, so the connection did not complete.'
        : 'Could not open the app to return the response.', 'error');
    }
    else if (connected && !relayed) {
      showConnected();
    }
  };

  const { context } = flow;
  // The store flag is read synchronously: a second tap before the re-render must not sign twice or answer twice.
  const reject = async (): Promise<void> => {
    const { inFlight, active } = useDappRequestStore.getState();

    // An already answered request (e.g. an unknown broadcast outcome) is not answered again.
    if (!inFlight && active?.request === request) {
      await finish(flow.rejectionUrl());
    }
  };
  const onRemoveAttempt = useEffectEvent((): void => {
    reject();
  });

  // The sheet cannot be dismissed: Android back answers the dApp like Cancel, and does nothing while signing.
  // Other removals (e.g. the reset on lock) pass, so the request is requeued rather than rejected.
  useEffect(() => navigation.addListener('beforeRemove', (event) => {
    if (!useDappRequestStore.getState().active || event.data.action.type !== 'GO_BACK') {
      return;
    }

    event.preventDefault();
    onRemoveAttempt();
  }), [navigation]);

  if (!request) {
    return null;
  }

  const handleApprove = async (): Promise<void> => {
    if (useDappRequestStore.getState().inFlight) {
      return;
    }

    setInFlight(true);
    // Wrapped so a request without a callback (null URL) still counts as approved.
    const outcome = await flow.approve(request.method === DappMethod.CONNECT ? undefined : withTransactionAuth)
      .then(callbackUrl => ({ approved: { callbackUrl } }), (error: unknown) => ({ approved: null, error }));
    const { approved } = outcome;

    setInFlight(false);

    if (!approved) {
      // A rejection on the Ledger is the user's answer: the dApp gets it now and the review closes, callback or not.
      if ('error' in outcome && isLedgerError(outcome.error, LedgerErrorKind.USER_REJECTED)) {
        finish(dappService.fail(request, outcome.error));
        return;
      }

      // An unknown broadcast outcome is final, so the dApp gets the hash now rather than when the sheet is closed.
      const callbackUrl = 'error' in outcome && outcome.error instanceof TransactionPendingError ? dappService.fail(request, outcome.error) : null;

      if (callbackUrl) {
        finish(callbackUrl);
      }

      return;
    }

    queryClient.invalidateQueries({ queryKey: queryKeys.balances() });

    // Nobody to answer: show the committed tx in the app, or Activity while it is still unconfirmed.
    const tx = approved.callbackUrl ? undefined : dappService.broadcastOf(request);

    if (tx && context) {
      queryClient.invalidateQueries({ queryKey: [...queryKeys.all, 'activities'] });
      setActive(null);

      if (tx.committed === false) {
        const routes = navigation.getState().routes;

        // Activity on the Home right below; a screen in between (e.g. a send in progress) is kept and shown instead.
        // Replacing this route with Main would stack a second Home.
        if (routes[routes.findIndex(item => item.key === route.key) - 1]?.name === 'Main') {
          navigation.popTo('Main', { screen: 'Wallet', params: { tab: 'activity' } });
        }
        else {
          navigation.goBack();
        }
      }
      else {
        navigation.replace('ActivityDetail', {
          activity: dappActivity(tx, flow.messages.map(message => message.title), context.address, flow.draftFee),
          networkId: context.network.id,
        });
      }

      return;
    }

    // A signed answer reviewed without a warning, or to https, must reach only one target, never a fallback.
    finish(approved.callbackUrl, deliversPinnedOnly(request, context?.unprotectedCallback), request.method === DappMethod.CONNECT ? request : undefined);
  };

  // Only a relay pairing keeps one session per app and account that the new one ends.
  const replacesConnection = request.method === DappMethod.CONNECT
    && request.callbackUrl !== undefined
    && isRelayCallbackUrl(request.callbackUrl)
    && context !== undefined
    && context !== null
    && relayService.hasLiveSession(request.callbackOrigin, context.account.id);

  return (
    <SheetPresentation dismissible={false} onDismiss={navigation.goBack}>
      <DappRequestPage
        title={flow.title}
        origin={request.callbackOrigin}
        originVerified={flow.originVerified}
        replacesConnection={replacesConnection}
        browserOnly={context?.browserOnly}
        callerPackage={request.callerPackage}
        // Other networks are switched to first, so only a message signature names its network.
        network={flow.signMessage ? flow.networkLabel ?? '-' : undefined}
        accountName={context?.account.name ?? '-'}
        risk={flow.risk}
        riskAcknowledged={flow.riskAcknowledged}
        onAcknowledgeRisk={flow.acknowledgeRisk}
        permissions={request.method === DappMethod.CONNECT ? CONNECT_PERMISSIONS : undefined}
        signMessage={flow.signMessage}
        messages={flow.messages}
        memo={isDappTransactionRequest(request) ? request.memo : undefined}
        fee={flow.feeLabel}
        storageDeposit={flow.storageDeposit}
        feeWarnings={flow.feeWarnings}
        callbackWarning={flow.callbackWarning}
        expandedCode={flow.expandedCode}
        onToggleCode={flow.toggleCode}
        codeReviewPending={flow.codeReviewPending}
        loading={flow.loading}
        error={flow.error}
        approveLabel={flow.approveLabel}
        approving={flow.approving}
        canApprove={flow.canApprove}
        onApprove={handleApprove}
        onReject={reject}
        networkSwitch={context && flow.needsSwitch
          ? {
              visible: !switchDismissed,
              networkName: context.network.networkName,
              onConfirm: (): void => {
                networkService.selectNetwork(context.network.id);
                bumpRevision();
              },
              onCancel: (): void => {
                setSwitchDismissed(true);
                reject();
              },
            }
          : undefined}
      />
    </SheetPresentation>
  );
};

// A crash while reviewing answers the dApp with an error instead of leaving it waiting.
export const DappRequestScreen = (props: Props): ReactElement => {
  const { dappService } = useContainer();
  const failRequest = (): void => {
    const { active, inFlight, setActive } = useDappRequestStore.getState();

    if (!active || inFlight) {
      return;
    }

    setActive(null);

    if (props.navigation.canGoBack()) {
      props.navigation.goBack();
    }

    // A crash's message is internal; the dApp only gets a generic failure.
    const callbackUrl = dappService.failUnexpected(active.request);

    if (callbackUrl) {
      void openDappCallback(callbackUrl);
    }
  };

  const fallbackErrorBoundary = (): null => null;

  return (
    <ErrorBoundary fallback={fallbackErrorBoundary} onError={failRequest}>
      <DappRequestContent {...props} />
    </ErrorBoundary>
  );
};
