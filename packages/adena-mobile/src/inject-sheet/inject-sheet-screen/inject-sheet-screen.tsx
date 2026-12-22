import { useQueryClient } from '@tanstack/react-query';
import React, { ReactElement, useEffect, useMemo, useRef, useState } from 'react';
import { TextInputInstance } from 'react-native';

import { CONNECT_PERMISSIONS, InjectSheetAuthView, InjectSheetPage, SheetAuthMode } from '../../components/pages';
import { toErrorMessage } from '../../core/error-message';
import { AppError, AppErrorCode, isAppError, TransactionPendingError } from '../../core/errors';
import { deliversPinnedOnly } from '../../deeplink/answer-target';
import { openByLink } from '../../deeplink/open-dapp-callback';
import { useContainer } from '../../di/container-provider';
import { DappMethod, DappRequest, isDappTransactionRequest } from '../../domain/dapp';
import { describeBiometricFailure } from '../../hooks/use-biometric-password';
import { useDappRequestFlow } from '../../hooks/use-dapp-request-flow';
import { TRANSACTION_AUTH_PROMPT } from '../../hooks/use-transaction-auth';
import NativeAdenaInjectSheet from '../../native/NativeAdenaInjectSheet';
import { queryKeys } from '../../queries/query-keys';
import { useBiometricStatusQuery, useWalletStatusQuery } from '../../queries/wallet.queries';
import { TRANSACTION_BIOMETRICS_INVALIDATED_MESSAGE, WalletStatus } from '../../services/wallet.service';
import { getBiometryLabel } from '../../utils/biometry';

// Per-sheet state: several sheets can be mounted at once and share the JS runtime.
export interface SheetSession {
  // Token from InjectSheetActivity's launch options; native calls only reach that activity.
  token?: string;
  // True while signing/broadcasting; a crash then must not answer the dApp a second time.
  inFlight: boolean;
  // True once the dApp was answered; no second approval or response.
  done: boolean;
  // Answers the dApp on back press; set by the mounted screen.
  onDismissRequest?: () => void;
}

export const createSheetSession = (token?: string): SheetSession => ({ token, inFlight: false, done: false });

// Hands the response back natively (Android) and closes the sheet with this token; false when nothing opened the
// callback (the sheet then stays open). pinnedOnly: the answer may reach only the launching package.
export const finishSheet = async (
  token: string | undefined,
  callbackUrl: string | null,
  pinnedOnly = false,
  recipientPackage: string | null = null,
): Promise<boolean> => {
  if (NativeAdenaInjectSheet && token) {
    if (callbackUrl) {
      return (await Promise.resolve(NativeAdenaInjectSheet.complete(token, callbackUrl, pinnedOnly, recipientPackage)).catch(() => false)) !== false;
    }

    NativeAdenaInjectSheet.dismiss(token);
    return true;
  }

  return callbackUrl ? openByLink(callbackUrl, pinnedOnly) : true;
};

const setSheetBusy = (token: string | undefined, busy: boolean): void => {
  if (NativeAdenaInjectSheet && token) {
    NativeAdenaInjectSheet.setBusy(token, busy);
  }
};

interface ParsedRequest {
  request: DappRequest | null;
  error?: string;
  duplicate?: boolean;
}

export interface InjectSheetScreenProps {
  requestUrl?: string;
  // Launching package reported by Android (not by the payload).
  callerPackage?: string;
  session?: SheetSession;
}

// A lost Transactions credential blocks the password path too, so it stays an error instead.
const isBiometricFallback = (error: unknown): boolean =>
  isAppError(error, AppErrorCode.BIOMETRICS_CANCELED)
  || isAppError(error, AppErrorCode.BIOMETRICS_UNAVAILABLE)
  || (isAppError(error, AppErrorCode.BIOMETRICS_INVALIDATED) && error.message !== TRANSACTION_BIOMETRICS_INVALIDATED_MESSAGE)
  || isAppError(error, AppErrorCode.INVALID_PASSWORD);

export const InjectSheetScreen = ({ requestUrl, callerPackage, session: providedSession }: InjectSheetScreenProps): ReactElement => {
  const { dappService, walletService } = useContainer();
  const queryClient = useQueryClient();
  const [ownSession] = useState(createSheetSession);
  const session = providedSession ?? ownSession;
  const status = useWalletStatusQuery().data ?? null;
  const biometric = useBiometricStatusQuery().data;
  const biometricLabel = biometric?.enabled ? getBiometryLabel(biometric.kind) : undefined;
  const [password, setPassword] = useState('');
  const [usePassword, setUsePassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string>();
  const [focusRequest, setFocusRequest] = useState(0);
  const passwordRef = useRef<TextInputInstance>(null);
  const [done, setDone] = useState(false);
  const [undelivered, setUndelivered] = useState<'answer' | 'connect'>();
  const biometricMode = Boolean(biometricLabel) && !usePassword;

  // Focus follows the switch to the password, once the field is rendered.
  useEffect(() => {
    if (focusRequest > 0) {
      passwordRef.current?.focus();
    }
  }, [focusRequest]);

  const switchToPassword = (message?: string): void => {
    setUsePassword(true);
    setPasswordError(message);
    setFocusRequest(value => value + 1);
  };

  const parsed = useMemo((): ParsedRequest => {
    if (!requestUrl) {
      return { request: null, error: 'No request was received.' };
    }

    try {
      const request = dappService.parseRequestUrl(requestUrl, callerPackage);

      return { request, duplicate: dappService.isProcessed(request) };
    }
    catch (error) {
      return { request: null, error: toErrorMessage(error) };
    }
  }, [callerPackage, dappService, requestUrl]);

  // Settles a tx left unconfirmed by an interrupted approval before the duplicate is answered on close.
  useEffect(() => {
    if (parsed.duplicate && parsed.request) {
      dappService.reconcile(parsed.request).catch(() => undefined);
    }
  }, [dappService, parsed]);

  // The overlay session is always locked, so connecting and signing both need fresh authentication.
  const flow = useDappRequestFlow(status === WalletStatus.EMPTY || parsed.duplicate || done ? null : parsed.request, {
    allowCrossNetwork: true,
    authorize: async () => {
      const signs = parsed.request?.method !== DappMethod.CONNECT;

      if (biometricMode) {
        // A biometric unlock stands in for the transaction prompt, so it fails closed like one when that credential is gone.
        if (signs) {
          await walletService.assertTransactionBiometricsAvailable();
        }

        await walletService.unlockWithBiometrics({ title: 'Confirm with biometrics', cancel: 'Cancel' });

        if (signs) {
          await walletService.assertTransactionBiometricsAvailable();
        }

        return;
      }

      if (!password) {
        throw new AppError(AppErrorCode.INVALID_PASSWORD, 'Enter your wallet password');
      }

      await walletService.unlock(password);

      // With "Transactions" on, a password alone does not sign; a biometric unlock above already counts.
      if (signs) {
        await walletService.confirmTransactionBiometrics(TRANSACTION_AUTH_PROMPT);
      }
    },
    release: () => walletService.lock(),
  });

  const unavailable = parsed.error
    ? { title: 'Invalid request', description: parsed.error }
    : status === WalletStatus.EMPTY
      ? { title: 'Set up Adena first', description: 'Create or import a wallet in Adena, then try again from the app.' }
      : parsed.duplicate
        ? { title: 'Request already handled', description: 'Adena already received this request. Close to send its status back to the app.' }
        : undelivered
          ? {
              title: 'Response not delivered',
              description: undelivered === 'connect'
                ? 'Adena could not open the app to return the response, so the connection did not complete. Go back to the app and connect again.'
                : 'Adena could not open the app to return the response. Go back to the app and try again.',
            }
          : done
            ? { title: 'Response sent', description: 'You can return to the app.' }
            : undefined;

  const { request, context } = flow;

  const auth: InjectSheetAuthView | undefined = request
    ? {
        mode: biometricMode ? SheetAuthMode.BIOMETRIC : SheetAuthMode.PASSWORD,
        biometricLabel,
        password,
        onChangePassword: (value: string): void => {
          setPassword(value);
          setPasswordError(undefined);
        },
        onUsePassword: biometricMode ? (): void => switchToPassword() : undefined,
        onUseBiometrics: biometricLabel && !biometricMode
          ? (): void => {
              setUsePassword(false);
              setPasswordError(undefined);
            }
          : undefined,
        passwordError,
        passwordRef,
      }
    : undefined;

  const answer = (callbackUrl: string | null, pinnedOnly = false, connected?: DappRequest): void => {
    session.done = true;
    const recipient = connected ? dappService.connectRecipientPackage(connected) : null;

    finishSheet(session.token, callbackUrl, pinnedOnly, recipient).then((delivered) => {
      if (!delivered) {
        if (connected) {
          dappService.undoConnect(connected);
        }

        setDone(true);
        setUndelivered(connected ? 'connect' : 'answer');
      }
    });
  };

  // A second tap before the re-render must not authorize, sign or answer twice.
  const handleApprove = async (): Promise<void> => {
    if (session.inFlight || session.done) {
      return;
    }

    flow.resetApproval();
    session.inFlight = true;
    setSheetBusy(session.token, true);
    let pendingUrl: string | null = null;
    // Wrapped so a request without a callback (null URL) still counts as approved.
    const approved = await flow.approve().then(callbackUrl => ({ callbackUrl }), (error: unknown) => {
      // An unknown broadcast outcome is final, so the dApp gets the hash now rather than when the sheet is closed.
      if (error instanceof TransactionPendingError && parsed.request) {
        pendingUrl = dappService.fail(parsed.request, error);
      }

      // Like every wallet password prompt: a cancel, lockout, changed enrollment or stale escrowed
      // password falls back to the focused password field, with biometrics still offered.
      if (biometricMode && isBiometricFallback(error)) {
        // The service turned biometric unlock off; refresh so it is not offered again.
        if (isAppError(error, AppErrorCode.BIOMETRICS_INVALIDATED)) {
          void queryClient.invalidateQueries({ queryKey: queryKeys.biometric() });
        }

        flow.resetApproval();
        switchToPassword(describeBiometricFailure(error, biometricLabel));
      }

      return null;
    });

    session.inFlight = false;

    const answered = approved ? approved.callbackUrl : pendingUrl;

    if (approved || answered) {
      setPassword('');
      setDone(true);
      // A signed answer reviewed without a warning must reach the launching package only, as it did at review.
      answer(
        answered,
        Boolean(request && deliversPinnedOnly(request, context?.unprotectedCallback)),
        request?.method === DappMethod.CONNECT ? request : undefined,
      );
    }

    // Cleared after the answer, so a back press cannot slip in before complete.
    setSheetBusy(session.token, false);
  };

  const handleReject = (): void => {
    if (session.inFlight) {
      return;
    }

    if (session.done) {
      finishSheet(session.token, null);
      return;
    }

    if (parsed.duplicate && parsed.request) {
      answer(dappService.answerDuplicate(parsed.request));
      return;
    }

    answer(unavailable ? null : flow.rejectionUrl());
  };

  useEffect(() => {
    session.onDismissRequest = handleReject;

    return (): void => {
      session.onDismissRequest = undefined;
    };
  });

  return (
    <InjectSheetPage
      title={flow.title}
      origin={request?.callbackOrigin}
      originVerified={flow.originVerified}
      callerPackage={request?.callerPackage}
      // The overlay signs on the requested network without switching, so it names any other network.
      network={flow.signMessage || context?.requiresNetworkSwitch ? flow.networkLabel : undefined}
      accountName={context?.account.name}
      risk={flow.risk}
      riskAcknowledged={flow.riskAcknowledged}
      onAcknowledgeRisk={flow.acknowledgeRisk}
      permissions={request?.method === DappMethod.CONNECT ? CONNECT_PERMISSIONS : undefined}
      signMessage={flow.signMessage}
      messages={flow.messages}
      memo={request && isDappTransactionRequest(request) ? request.memo : undefined}
      fee={flow.feeLabel}
      storageDeposit={flow.storageDeposit}
      feeWarnings={flow.feeWarnings}
      callbackWarning={flow.callbackWarning}
      browserOnly={context?.browserOnly}
      expandedCode={flow.expandedCode}
      onToggleCode={flow.toggleCode}
      codeReviewPending={flow.codeReviewPending}
      loading={flow.loading || status === null}
      error={flow.error}
      unavailable={unavailable}
      auth={auth}
      approveLabel={flow.approveLabel}
      approving={flow.approving}
      canApprove={!done && flow.canApprove && (auth?.mode !== SheetAuthMode.PASSWORD || password.length > 0)}
      onApprove={handleApprove}
      onReject={handleReject}
    />
  );
};
