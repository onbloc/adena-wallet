import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import BigNumber from 'bignumber.js';
import { useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';

import { DappFeeWarning, DappMessageView, DappRiskSubject, DappRiskView, hostOf } from '../components/pages';
import { APP_CONFIG } from '../config/app';
import { ORIGIN_POLICY } from '../config/origin-policy';
import { REALM_POLICY } from '../config/realm-policy';
import { toErrorMessage } from '../core/error-message';
import { AppError, AppErrorCode, isAppError } from '../core/errors';
import { useContainer } from '../di/container-provider';
import { classifyOrigin, classifyTransaction, DappMethod, DappRequest, DappRisk, isDappTransactionRequest } from '../domain/dapp';
import { Token, tokenPriceKey, TokenType } from '../domain/token';
import { MessageKind, MessageSummary } from '../domain/transaction';
import { storageDepositLabel } from '../presenters/fee.presenter';
import { queryKeys } from '../queries/query-keys';
import { isRelayCallbackUrl, signingOriginOf } from '../relay/relay-protocol';
import { DAPP_FEE_WARNING_MULTIPLIER, DappRequestContext, PreparedDappTransaction } from '../services/dapp.service';
import { PriceService, TokenPriceMap } from '../services/price.service';
import { formatTokenAmount, parseCoin } from '../utils/amount';
import { formatUSD } from '../utils/price';
import { useApprovalDelay } from './use-approval-delay';

const TITLES: Record<DappRequest['method'], { title: string; approve: string }> = {
  [DappMethod.CONNECT]: { title: 'Connect request', approve: 'Connect' },
  [DappMethod.SIGN_TRANSACTION]: { title: 'Signature request', approve: 'Sign' },
  [DappMethod.SIGN_AND_BROADCAST]: { title: 'Transaction request', approve: 'Confirm' },
  [DappMethod.SIGN_ARBITRARY]: { title: 'Signature request', approve: 'Sign' },
};

const isOverRelay = ({ callbackUrl }: DappRequest): boolean => callbackUrl !== undefined && isRelayCallbackUrl(callbackUrl);

// A message signature names the host the answer is bound to, never a name or host the app declares.
const titleOf = (request: DappRequest): string =>
  (request.method === DappMethod.SIGN_ARBITRARY && !isOverRelay(request) ? `Request from ${hostOf(request.callbackOrigin)}` : TITLES[request.method].title);

// What a sign-arbitrary request asks to sign, for the review sheet.
export interface DappSignMessageView {
  message: string;
  purpose: string;
  // The site the proof is bound to.
  origin: string;
  // The app only declared that site, over the relay.
  siteDeclared: boolean;
}

export interface DappRequestFlowOptions {
  // The overlay sheet signs on the requested network without changing the wallet's selection.
  allowCrossNetwork: boolean;
  // Runs right before connecting or signing, e.g. biometric unlock; throwing aborts the approval.
  authorize?: () => Promise<void>;
  // Runs after approval settles, e.g. re-locking the overlay's session.
  release?: () => void;
}

// Review/approve/reject logic shared by the in-app request screen and the Android overlay sheet.
export interface DappRequestFlow {
  request: DappRequest | null;
  context: DappRequestContext | undefined;
  // Network the request signs on; the requested chain id until it resolves.
  networkLabel: string | undefined;
  needsSwitch: boolean;
  isTransaction: boolean;
  // Set for a sign-arbitrary request.
  signMessage: DappSignMessageView | undefined;
  // The requester's site is on the verified list and bound to this request's answer; never for transactions.
  originVerified: boolean;
  title: string;
  approveLabel: string;
  messages: DappMessageView[];
  // Connect requests and plain sends are about the app; other transactions are classified by the realm policy once prepared.
  risk: DappRiskView | undefined;
  // A malicious request can be approved only after the user acknowledges the risk.
  riskAcknowledged: boolean;
  acknowledgeRisk: (acknowledged: boolean) => void;
  feeLabel: string | undefined;
  // Raw gas fee of the prepared draft, e.g. "1000ugnot".
  draftFee: string | undefined;
  // Locked on top of the fee when positive, or a notice when it could not be estimated.
  storageDeposit: string | undefined;
  // Set when the dApp's fee is far above the wallet's estimate; approval stays possible.
  feeWarnings: DappFeeWarning[];
  // Set when the signed response is returned through a link another app could open; approval stays possible.
  callbackWarning: string | undefined;
  // Code files are `${messageIndex}:${fileIndex}`; Approve waits until every one was opened.
  expandedCode: string[];
  toggleCode: (id: string) => void;
  codeReviewPending: boolean;
  loading: boolean;
  error: string | undefined;
  canApprove: boolean;
  approving: boolean;
  // Resolves to the callback URL, or null for a request without a callback. `authorize` wraps the approval in a check
  // made after the tap (e.g. biometrics); what it takes on screen does not restart the delay.
  approve: (authorize?: (run: () => Promise<string | null>) => Promise<string | null>) => Promise<string | null>;
  resetApproval: () => void;
  // Callback URL answering the dApp with a rejection, or with the resolution/approval error.
  rejectionUrl: () => string | null;
}

interface FundsCheck {
  insufficient: AppError | null;
}

// requestId is chosen by the dApp, so the cached draft is keyed by the whole request (minus receive time).
const requestDigest = (request: DappRequest | null): string =>
  request ? bytesToHex(sha256(utf8ToBytes(JSON.stringify({ ...request, receivedAt: undefined })))) : '';

const PRICE_STALE_MS = 30_000;

export const CALLBACK_WARNING = 'The signed response is returned through a link that another installed app could also open. Approve only if you trust the apps on this device.';

export const useDappRequestFlow = (request: DappRequest | null, options: DappRequestFlowOptions): DappRequestFlow => {
  const { dappService, tokenService, priceService } = useContainer();
  const queryClient = useQueryClient();
  const digest = useMemo(() => requestDigest(request), [request]);

  const resolve = (): { context?: DappRequestContext; error?: string; cause?: unknown } => {
    if (!request) {
      return {};
    }

    try {
      return { context: dappService.resolveContext(request) };
    }
    catch (error) {
      return { error: toErrorMessage(error), cause: error };
    }
  };
  const { context, error: resolveError, cause: resolveCause } = resolve();
  const needsSwitch = Boolean(context?.requiresNetworkSwitch) && !options.allowCrossNetwork;
  const isTransaction = request !== null && isDappTransactionRequest(request);
  const originRisk = request ? classifyOrigin(request, ORIGIN_POLICY) : undefined;

  const preparedKey = [...queryKeys.all, 'dapp-request', request?.callbackOrigin, request?.method, request?.requestId, digest, context?.network.id, context?.account.id];
  const preparedKeyHash = JSON.stringify(preparedKey);

  // A finished (approved, rejected or unmounted) request drops its draft and funds check.
  useEffect(() => (): void => queryClient.removeQueries({ queryKey: JSON.parse(preparedKeyHash) }), [preparedKeyHash, queryClient]);

  // The last error from the wallet's own approval step (after authorization); the dApp hears it instead of a rejection.
  const [attempt, setAttempt] = useState<{ key: string; error: unknown } | null>(null);
  const attemptError = attempt && attempt.key === digest ? attempt.error : undefined;
  const attempted = async (run: () => Promise<string | null> | string | null): Promise<string | null> => {
    try {
      return await run();
    }
    catch (error) {
      setAttempt({ key: digest, error });
      throw error;
    }
  };
  // Approving again would only answer DUPLICATE_REQUEST and hide the pending hash or the recorded outcome.
  const approvalLocked = isAppError(attemptError, AppErrorCode.TRANSACTION_PENDING) || isAppError(attemptError, AppErrorCode.DUPLICATE_REQUEST)
    || (attemptError !== undefined && request !== null && dappService.isProcessed(request));

  // Tokens moved by value transfers, from the wallet's known list; an unknown token stays a plain call.
  const transferTokensOf = (summaries: MessageSummary[], { account, network }: DappRequestContext): (Token | undefined)[] => {
    if (!summaries.some(summary => summary.transfer)) {
      return [];
    }

    const known = tokenService.getCachedTokenList(account, network);

    return summaries.map(({ transfer }) => transfer && known.find(token => (transfer.denom
      ? token.denom === transfer.denom
      : token.type === TokenType.GRC20 && token.pkgPath === transfer.tokenPath)));
  };

  const fundsKey = [...preparedKey, 'funds'];
  // Only a balance the request cannot cover blocks it; an unreadable one is checked again before signing.
  // A failed read never clears a shortfall already confirmed: only a successful read can.
  const checkFunds = async (reviewed: PreparedDappTransaction, resolved: DappRequestContext): Promise<FundsCheck> => {
    try {
      await dappService.checkFunds(reviewed, resolved);
      return { insufficient: null };
    }
    catch (error) {
      if (isAppError(error, AppErrorCode.INSUFFICIENT_BALANCE)) {
        return { insufficient: error };
      }

      return queryClient.getQueryData<FundsCheck>(fundsKey) ?? { insufficient: null };
    }
  };

  const prepared = useQuery({
    queryKey: preparedKey,
    queryFn: async () => {
      if (!request || !isDappTransactionRequest(request) || !context) {
        throw new Error('Nothing to prepare');
      }

      const result = await dappService.prepareTransaction(request, context);

      // Seeded here so the review never shows an unchecked request as approvable.
      queryClient.setQueryData(fundsKey, await checkFunds(result, context));
      return { ...result, tokens: transferTokensOf(result.summaries, context) };
    },
    enabled: isTransaction && Boolean(context) && !needsSwitch,
    retry: false,
    staleTime: Infinity,
  });

  // Balance only, apart from the draft: it runs again on returning to the app (e.g. after a top-up) without simulating.
  const funds = useQuery({
    queryKey: fundsKey,
    queryFn: () => {
      if (!prepared.data || !context) {
        throw new Error('Nothing to check');
      }

      return checkFunds(prepared.data, context);
    },
    enabled: Boolean(prepared.data && context),
    retry: false,
    staleTime: Infinity,
  });
  const fundsError = funds.data?.insufficient ?? undefined;

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        queryClient.invalidateQueries({ queryKey: [...JSON.parse(preparedKeyHash), 'funds'], exact: true });
      }
    });

    return (): void => subscription.remove();
  }, [preparedKeyHash, queryClient]);

  const approve = useMutation({
    mutationFn: async () => {
      if (!request || !context) {
        throw new Error('Request is not ready');
      }

      // A failure after authorize opened the session (e.g. while restoring accounts) must still release it.
      const authorized = async (run: () => Promise<string | null> | string | null): Promise<string | null> => {
        try {
          await options.authorize?.();
          return await run();
        }
        finally {
          options.release?.();
        }
      };

      if (request.method === DappMethod.CONNECT) {
        return authorized(() => attempted(() => dappService.approveConnect(request, context)));
      }

      if (request.method === DappMethod.SIGN_ARBITRARY) {
        return authorized(() => attempted(() => dappService.approveSignArbitrary(request, context)));
      }

      const reviewed = prepared.data;

      if (!reviewed) {
        throw new Error('Transaction is not ready');
      }

      return authorized(() => attempted(() => dappService.approveTransaction(request, context, reviewed)));
    },
  });

  // What the user is asked to approve; reading code, ticking the risk box or re-checking funds leaves it unchanged.
  const reviewable = context && !needsSwitch && (!isTransaction || prepared.data)
    ? JSON.stringify([digest, context.network.id, context.account.id, prepared.data?.draft ?? null])
    : null;
  const delay = useApprovalDelay(reviewable);
  const refuseEarlyApproval = (): never => {
    throw new AppError(AppErrorCode.REQUEST_IN_PROGRESS, 'Review the request before approving it.');
  };

  const network = context?.network;
  const transferTokens = prepared.data?.tokens ?? [];
  const pricedTokens = [...new Map(transferTokens.filter((token): token is Token => Boolean(token)).map(token => [token.id, token])).values()];
  const prices = useQuery<TokenPriceMap>({
    queryKey: queryKeys.prices(network?.id ?? '', pricedTokens.map(token => token.id)),
    queryFn: () => (network ? priceService.getPrices(pricedTokens, network) : Promise.resolve({})),
    // Short-circuits before touching the price service when nothing is sent.
    enabled: pricedTokens.length > 0 && network !== undefined && priceService.isSupported(network),
    staleTime: PRICE_STALE_MS,
  });

  const feeToken = network?.feeToken;
  const fee = prepared.data ? parseCoin(prepared.data.draft.fee.gasFee) : null;
  const summaries = prepared.data?.summaries ?? [];
  const messages: DappMessageView[] = summaries.map((summary, index) => {
    const token = transferTokens[index];

    if (!summary.transfer) {
      return summary;
    }

    // Unlisted token: no decimals to scale by, so the raw amount and the token path are shown as-is.
    if (!token) {
      return { ...summary, sending: { amount: summary.transfer.amount, tokenPath: summary.transfer.tokenPath ?? summary.transfer.denom } };
    }

    const usd = PriceService.valueOf(summary.transfer.amount, token, prices.data?.[tokenPriceKey(token.id, token.networkId)]);

    return {
      ...summary,
      sending: {
        amount: `${formatTokenAmount(summary.transfer.amount, token.decimals)} ${token.symbol}`,
        ...(usd === null ? {} : { usd: formatUSD(usd) }),
        token: { symbol: token.symbol, imageUrl: token.imageUrl, localIcon: token.localIcon },
      },
    };
  });
  const classify = (): DappRiskView | undefined => {
    if (!request) {
      return undefined;
    }

    // The site itself decides a connect or message signature; a blocked site decides everything.
    if (request.method === DappMethod.CONNECT || request.method === DappMethod.SIGN_ARBITRARY || originRisk === DappRisk.MALICIOUS) {
      return { level: originRisk ?? DappRisk.UNVERIFIED, subject: DappRiskSubject.APP };
    }

    if (!prepared.data || !network) {
      return undefined;
    }

    // Plain sends reach no contract, so only the app itself is left to doubt.
    const sendsOnly = summaries.every(summary => summary.kind === MessageKind.TRANSFER);

    return { level: classifyTransaction(summaries, REALM_POLICY, network), subject: sendsOnly ? DappRiskSubject.APP : DappRiskSubject.CONTRACT };
  };
  const risk = classify();
  const [acknowledgement, setAcknowledgement] = useState<{ key: string; acknowledged: boolean }>({ key: digest, acknowledged: false });
  const riskAcknowledged = acknowledgement.key === digest && acknowledgement.acknowledged;
  const riskBlocks = risk?.level === DappRisk.MALICIOUS && !riskAcknowledged;
  const estimated = prepared.data?.estimatedFee ? parseCoin(prepared.data.estimatedFee.gasFee) : null;
  const codeIds = messages.flatMap((message, position) => (message.code ?? []).map((_, file) => `${position}:${file}`));
  // Another request may reuse the id (e.g. from another relay session), so its code is reviewed again.
  const reviewKey = digest;
  const [review, setReview] = useState<{ key: string; expanded: string[]; viewed: string[] }>({ key: reviewKey, expanded: [], viewed: [] });
  const current = review.key === reviewKey ? review : { key: reviewKey, expanded: [], viewed: [] };
  const codeReviewPending = codeIds.some(id => !current.viewed.includes(id));
  const formatFee = (amount: string): string | undefined =>
    feeToken ? `${formatTokenAmount(amount, feeToken.decimals)} ${feeToken.symbol}` : undefined;

  // Each is a notice only; none blocks approval.
  const feeWarnings = (): DappFeeWarning[] => {
    const high = 'High network fee';

    return [
      ...(estimated
        ? [{ title: high, description: `The app set a fee more than ${DAPP_FEE_WARNING_MULTIPLIER}x the estimated ${formatFee(estimated.amount) ?? estimated.amount}. Approve only if you expect it.` }]
        : []),
      ...(fee?.denom === 'ugnot' && new BigNumber(fee.amount).gt(APP_CONFIG.dappHighFeeUgnot)
        ? [{ title: high, description: 'This network fee is over 1 GNOT. Make sure you expect this charge.' }]
        : []),
      ...(prepared.data?.estimateFailed
        ? [{ title: 'Network fee not estimated', description: 'The network fee could not be estimated. This transaction may fail.' }]
        : []),
    ];
  };

  return {
    request,
    context,
    networkLabel: network ? `${network.chainName} ${network.networkName}` : request?.chainId,
    needsSwitch,
    isTransaction,
    signMessage: request?.method === DappMethod.SIGN_ARBITRARY
      ? { message: request.data, purpose: request.purpose, origin: signingOriginOf(request), siteDeclared: isOverRelay(request) }
      : undefined,
    originVerified: originRisk === DappRisk.VERIFIED,
    title: request ? titleOf(request) : '',
    approveLabel: request ? TITLES[request.method].approve : '',
    messages,
    risk,
    riskAcknowledged,
    acknowledgeRisk: (acknowledged: boolean): void => setAcknowledgement({ key: digest, acknowledged }),
    feeLabel: fee ? formatFee(fee.amount) : undefined,
    draftFee: prepared.data?.draft.fee.gasFee,
    storageDeposit: prepared.data && feeToken ? storageDepositLabel(prepared.data, feeToken) : undefined,
    feeWarnings: feeWarnings(),
    callbackWarning: context?.unprotectedCallback ? CALLBACK_WARNING : undefined,
    expandedCode: current.expanded,
    toggleCode: (id: string): void => setReview(() => ({
      key: reviewKey,
      expanded: current.expanded.includes(id) ? current.expanded.filter(item => item !== id) : [...current.expanded, id],
      viewed: current.viewed.includes(id) ? current.viewed : [...current.viewed, id],
    })),
    codeReviewPending,
    loading: isTransaction && prepared.isFetching,
    error: resolveError
      ?? (prepared.error ? toErrorMessage(prepared.error) : undefined)
      ?? (fundsError ? toErrorMessage(fundsError) : undefined)
      ?? (approve.error ? toErrorMessage(approve.error) : undefined),
    canApprove: Boolean(context) && !needsSwitch && (!isTransaction || (Boolean(prepared.data) && !fundsError))
      && !codeReviewPending && !riskBlocks && !approve.isPending && !approvalLocked && delay.ready,
    approving: approve.isPending,
    approve: async (authorize): Promise<string | null> => {
      if (!delay.isReady()) {
        refuseEarlyApproval();
      }

      const tapped = delay.current();
      const run = (): Promise<string | null> => (delay.current() === tapped ? approve.mutateAsync() : refuseEarlyApproval());

      return authorize ? authorize(run) : run();
    },
    resetApproval: (): void => approve.reset(),
    // Callback URL answering the dApp with a rejection, or with the resolution/approval error.
    rejectionUrl: (): string | null => {
      if (!request) {
        return null;
      }

      // The original error keeps its code (e.g. NOT_CONNECTED, TRANSACTION_PENDING) in the dApp response.
      if (resolveError) {
        return dappService.fail(request, resolveCause ?? new Error(resolveError));
      }

      if (attemptError !== undefined) {
        return dappService.fail(request, attemptError);
      }

      // A request the balance cannot cover tells the dApp why, not that the user declined.
      return fundsError ? dappService.fail(request, fundsError) : dappService.reject(request);
    },
  };
};
