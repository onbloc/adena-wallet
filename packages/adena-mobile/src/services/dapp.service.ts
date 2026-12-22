import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

import { AppError, AppErrorCode, isAppError, TransactionPendingError, VIEW_ONLY_ACCOUNT_MESSAGE } from '../core/errors';
import { isLedgerError, LedgerError, LedgerErrorKind } from '../crypto/ledger/ledger-errors';
import {
  getSignArbitraryParamsError,
  SIGN_ARBITRARY_NO_ORIGIN_ERROR,
  SIGN_ARBITRARY_SIGNER_MISMATCH_ERROR,
  SIGN_ARBITRARY_UNBOUND_ORIGIN_ERROR,
  validateArbitraryChainId,
  validateArbitraryOrigin,
  validateLedgerArbitraryMessage,
} from '../crypto/sign-arbitrary';
import { AnswerTarget, carriesSignature, isPinnedByTransport, PACKAGE_NAME_PATTERN } from '../deeplink/answer-target';
import { buildCallbackUrl, parseDappRequestUrl } from '../deeplink/dapp-protocol';
import { isLedgerAccount, isWatchAccount, KeyAccount } from '../domain/account';
import { DappMethod, DappRequest, DappResponse, DappResponseStatus, DappSignArbitraryRequest, DappTransactionRequest, isOriginBound } from '../domain/dapp';
import { FeeEstimate, StorageDepositEstimate, storageDepositOf } from '../domain/fee';
import { ChainFamily, Network } from '../domain/network';
import { MessageSummary, TransactionDraft, TransactionFee } from '../domain/transaction';
import { relayCallbackTopic } from '../relay/relay-protocol';
import { GnoMessageType } from '../repositories/chain/gno/gno-messages';
import {
  MemoryProcessedDappRequestRepository,
  ProcessedDappRequest,
  ProcessedDappRequestRepository,
  ProcessedDappRequestState,
} from '../repositories/processed-dapp-request.repository';
import { getDefaultTokensFor } from '../resources';
import { isValidAddress } from '../utils/address';
import { parseCoin } from '../utils/amount';
import { BigNumber } from '../utils/big-number';
import { isBlockedRpcUrl } from '../utils/rpc-url';
import { AccountService } from './account.service';
import { ConnectedAppService } from './connected-app.service';
import { NetworkService } from './network.service';
import { LEDGER_GNO_ONLY_MESSAGE, LEDGER_OVERLAY_MESSAGE, TransactionService } from './transaction.service';

const GAS_WANTED_PATTERN = /^[1-9]\d{0,17}$/;

// A dApp fee above this multiple of the wallet's estimate is flagged (never blocked).
export const DAPP_FEE_WARNING_MULTIPLIER = 3;

// Longest an approval waits for earlier txs to be checked on chain; past it the guard decides on what is stored.
export const DAPP_SETTLE_TIMEOUT_MS = 10_000;

// Resolves when `task` settles or the time is up, whichever comes first; never rejects.
const settleWithin = (task: Promise<unknown>, timeoutMs: number): Promise<void> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });

  return Promise.race([task.then(() => undefined, () => undefined), timeout]).finally(() => clearTimeout(timer));
};

const duplicateRequest = (): AppError => new AppError(AppErrorCode.DUPLICATE_REQUEST, 'This request is already being handled.');

type ResponseBody = Omit<DappResponse, 'requestId'>;

const failure = (code: string, message: string, data?: Record<string, unknown>): ResponseBody =>
  ({ status: DappResponseStatus.FAILURE, error: { code, message }, ...(data ? { data } : {}) });

const PENDING_MESSAGE = new TransactionPendingError('').message;

const ANSWERED = failure(AppErrorCode.DUPLICATE_REQUEST, 'This request was already answered.');

const UNEXPECTED = failure(AppErrorCode.UNEXPECTED_ERROR, 'The request could not be completed');

// Only AppError messages (written for dApps) are forwarded; anything else stays generic.
const failureOf = (error: unknown): ResponseBody => {
  if (!isAppError(error)) {
    return UNEXPECTED;
  }

  // An unknown broadcast outcome carries the hash, so the dApp can track the transaction.
  return failure(error.code, error.message, error instanceof TransactionPendingError ? { hash: error.hash } : undefined);
};

// What the dApp was (or will be) told, kept so a duplicate gets the same outcome instead of a new prompt.
const toProcessed = (response: ResponseBody): ProcessedDappRequest => {
  const hash = response.data?.hash;
  const tx = typeof hash === 'string' ? { hash } : undefined;

  if (response.status === DappResponseStatus.SUCCESS) {
    const { height, committed } = response.data ?? {};

    return tx
      ? {
          state: ProcessedDappRequestState.DONE,
          tx: { ...tx, ...(typeof height === 'string' ? { height } : {}), ...(typeof committed === 'boolean' ? { committed } : {}) },
        }
      : { state: ProcessedDappRequestState.DONE };
  }

  const pending = response.error?.code === AppErrorCode.TRANSACTION_PENDING && tx;

  return { state: pending ? ProcessedDappRequestState.PENDING : ProcessedDappRequestState.FAILED, ...(pending ? { tx } : {}), error: response.error };
};

const fromProcessed = ({ state, tx, error }: ProcessedDappRequest): ResponseBody => {
  switch (state) {
    case ProcessedDappRequestState.IN_PROGRESS:
      // Once the tx is journaled it may be on chain, so the dApp gets its hash.
      if (tx) {
        return failure(AppErrorCode.TRANSACTION_PENDING, PENDING_MESSAGE, { hash: tx.hash });
      }

      return failure(AppErrorCode.REQUEST_IN_PROGRESS, 'This request is still being processed. Wait for its result.');
    case ProcessedDappRequestState.PENDING:
      return failure(error?.code ?? AppErrorCode.TRANSACTION_PENDING, error?.message ?? PENDING_MESSAGE, tx && { hash: tx.hash });
    case ProcessedDappRequestState.DONE:
      return tx ? { status: DappResponseStatus.SUCCESS, data: { ...tx } } : ANSWERED;
    default:
      return error ? failure(error.code, error.message) : ANSWERED;
  }
};

// Null when the request has no callback: nobody is answered.
const answerUrl = (request: DappRequest, response: ResponseBody): string | null =>
  (request.callbackUrl ? buildCallbackUrl(request.callbackUrl, { requestId: request.requestId, ...response }) : null);

// Relay session requests are scoped to the session's account (a re-paired session keeps it), pairing requests
// to their pairing topic; deep links keep the origin and id key. Relay keys are JSON, so no dApp-chosen id can collide.
const processedKey = (request: DappRequest): string => {
  const { callbackOrigin, requestId, accountId, callbackUrl } = request;

  if (accountId !== undefined) {
    return JSON.stringify([callbackOrigin, requestId, 'account', accountId]);
  }

  const topic = callbackUrl ? relayCallbackTopic(callbackUrl) : null;

  return topic ? JSON.stringify([callbackOrigin, requestId, 'topic', topic]) : `${callbackOrigin}\n${requestId}`;
};

const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }

  return value !== null && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical((value as Record<string, unknown>)[key])]))
    : value;
};

// What a relay session request asks to sign, whatever the key order; the fee is left out, so a retry with a new
// estimate is still the same transaction. Deep link and pairing requests have none.
const contentDigest = (request: DappRequest): string | undefined => (request.accountId !== undefined && 'messages' in request
  ? bytesToHex(sha256(utf8ToBytes(JSON.stringify(canonical([request.method, request.chainId, request.messages, request.memo])))))
  : undefined);

// Its id was answered for another transaction: neither that answer nor a new prompt (which could broadcast twice) fits.
const REUSED_ID = failure(AppErrorCode.INVALID_REQUEST, 'This request id was already used for another transaction. Send it with a new id.');

const reusedId = (request: DappRequest, record: ProcessedDappRequest | undefined): boolean =>
  record?.digest !== undefined && record.digest !== contentDigest(request);

// Every record of a relay session request names what it signed, so a reused id is told apart, and keeps the
// request's deadline, so the record outlives it.
const recordOf = (request: DappRequest, record: ProcessedDappRequest): ProcessedDappRequest => {
  const digest = contentDigest(request);

  return { ...record, ...(digest ? { digest } : {}), ...(request.expiresAt !== undefined ? { expiresAt: request.expiresAt } : {}) };
};

const exceedsEstimate = (requested: TransactionFee, estimated: TransactionFee): boolean => {
  const fee = parseCoin(requested.gasFee);
  const estimate = parseCoin(estimated.gasFee);

  return Boolean(fee && estimate && fee.denom === estimate.denom && new BigNumber(estimate.amount).gt(0)
    && new BigNumber(fee.amount).gt(new BigNumber(estimate.amount).times(DAPP_FEE_WARNING_MULTIPLIER)));
};

// What the messages move out of the signer in `denom`: a bank send's amount, a call/run/package's send.
// `net` is what leaves for good; `peak` is the most the balance must cover at one point, since a send to the signer
// is only a temporary debit that the next message can spend again.
// Counting stops after the first VM message: it may pay the signer back (e.g. a wugnot withdraw), so what later
// messages send is not known to exceed the starting balance; the simulation already ran them in order.
const spentIn = (messages: unknown[], denom: string, signer: string): { net: BigNumber; peak: BigNumber } => {
  let net = new BigNumber(0);
  let peak = new BigNumber(0);

  for (const message of messages) {
    const { type, value } = message as { type?: unknown; value?: { amount?: unknown; send?: unknown; to_address?: unknown } };
    const coins = typeof value?.amount === 'string' ? value.amount : typeof value?.send === 'string' ? value.send : '';
    let amount = new BigNumber(0);

    for (const coin of coins.split(',')) {
      const parsed = parseCoin(coin.trim());

      if (parsed?.denom === denom) {
        amount = amount.plus(parsed.amount);
      }
    }

    if (type === GnoMessageType.BANK_MSG_SEND && value?.to_address === signer) {
      peak = BigNumber.max(peak, net.plus(amount));
      continue;
    }

    net = net.plus(amount);
    peak = BigNumber.max(peak, net);

    if (type !== GnoMessageType.BANK_MSG_SEND) {
      break;
    }
  }

  return { net, peak };
};

export interface DappRequestContext {
  network: Network;
  // dApps always talk to the selected account, which must be able to sign.
  account: KeyAccount;
  address: string;
  // True when the request targets a network other than the selected one.
  requiresNetworkSwitch: boolean;
  // Set when a signed answer goes back through a link another installed app could open; the review warns about it.
  unprotectedCallback?: string;
}

// Carries the simulated net storage deposit, or storageDepositUnknown when it could not be estimated.
export interface PreparedDappTransaction extends StorageDepositEstimate {
  draft: TransactionDraft;
  summaries: MessageSummary[];
  // Set when the dApp's fee exceeds DAPP_FEE_WARNING_MULTIPLIER x the estimate.
  estimatedFee?: TransactionFee;
}

export type ReviewedDappTransaction = Pick<PreparedDappTransaction, 'draft' | 'storageDeposit' | 'storageDepositUnknown'>;

// What the extension checks before showing a sign-arbitrary prompt, with the same reasons.
const assertSignable = (request: DappSignArbitraryRequest, network: Network, address: string): void => {
  const invalidRequest = (message: string): never => {
    throw new AppError(AppErrorCode.INVALID_REQUEST, message);
  };

  if (network.family !== ChainFamily.GNO) {
    throw new AppError(AppErrorCode.UNSUPPORTED_NETWORK, 'Arbitrary message signing is available on Gno networks only');
  }

  // Signing checks it again; refusing here keeps the user from approving a proof that cannot be signed.
  const chainIdError = validateArbitraryChainId(network.chainId);

  if (chainIdError) {
    invalidRequest(chainIdError);
  }

  if (!isValidAddress(request.signer, network.addressPrefix)) {
    invalidRequest('signer must be a bech32 address');
  }

  const paramsError = getSignArbitraryParamsError(request);

  if (paramsError) {
    invalidRequest(paramsError);
  }

  // The proof binds the origin, so an app scheme (no web origin) cannot ask for one.
  if (!request.callbackOrigin.toLowerCase().startsWith('https://')) {
    invalidRequest(SIGN_ARBITRARY_NO_ORIGIN_ERROR);
  }

  // Only an origin the answer goes back to may be bound; a declared one could be replayed against that site.
  if (!isOriginBound(request)) {
    invalidRequest(SIGN_ARBITRARY_UNBOUND_ORIGIN_ERROR);
  }

  const originError = validateArbitraryOrigin(request.callbackOrigin);

  if (originError) {
    invalidRequest(originError);
  }

  if (address !== request.signer) {
    throw new AppError(AppErrorCode.ACCOUNT_MISMATCH, SIGN_ARBITRARY_SIGNER_MISMATCH_ERROR);
  }
};

const assertLedgerSignable = (request: DappRequest, network: Network, available: boolean): void => {
  if (!available) {
    throw new LedgerError(LedgerErrorKind.UNAVAILABLE, LEDGER_OVERLAY_MESSAGE);
  }

  if (network.family !== ChainFamily.GNO) {
    throw new LedgerError(LedgerErrorKind.UNAVAILABLE, LEDGER_GNO_ONLY_MESSAGE);
  }

  const invalid = request.method === DappMethod.SIGN_ARBITRARY
    ? validateLedgerArbitraryMessage({ chainId: network.chainId, signer: request.signer, data: request.data, origin: request.callbackOrigin, purpose: request.purpose })
    : null;

  if (invalid) {
    throw new AppError(AppErrorCode.INVALID_REQUEST, invalid);
  }
};

// Handles external dApp requests received through deep links.
export class DappService {
  // Transaction approvals running in this process; an in-progress mark outside it was interrupted.
  private readonly approving = new Set<string>();

  constructor(
    private readonly networkService: NetworkService,
    private readonly accountService: AccountService,
    private readonly transactionService: TransactionService,
    private readonly connectedAppService: ConnectedAppService,
    private readonly processedRequests: ProcessedDappRequestRepository = new MemoryProcessedDappRequestRepository(),
    private readonly now: () => number = Date.now,
    // Throws when the transport behind a request is gone (e.g. a disconnected relay session).
    private readonly assertActive: (request: DappRequest) => void = () => undefined,
    // User rejections, bounded apart from approvals: losing one only lets the request be asked again.
    private readonly rejectedRequests: ProcessedDappRequestRepository = new MemoryProcessedDappRequestRepository(),
    // True when only the requester can open the answer (platform check: verified links, Android launcher).
    private readonly isAnswerPinned: (target: AnswerTarget) => boolean = isPinnedByTransport,
    // False where no Ledger can be reached (the Android overlay); such requests ask the user to open Adena.
    private readonly canSignWithLedger: () => boolean = () => false,
  ) {}

  // The review's answer target per request, so re-renders do not repeat the (sync, native) check or flip the warning.
  private readonly reviewedTargets = new WeakMap<DappRequest, { unprotected?: string }>();

  // The callback a signed answer would be returned through although another app could open it.
  private unprotectedCallbackOf(request: DappRequest): string | undefined {
    return carriesSignature(request.method) && !this.isAnswerPinned(request) ? request.callbackUrl : undefined;
  }

  private reviewedUnprotectedCallbackOf(request: DappRequest): string | undefined {
    let reviewed = this.reviewedTargets.get(request);

    if (!reviewed) {
      reviewed = { unprotected: this.unprotectedCallbackOf(request) };
      this.reviewedTargets.set(request, reviewed);
    }

    return reviewed.unprotected;
  }

  // Checked again right before signing: a target pinned at review (no warning) may have stopped resolving.
  private assertReviewedTarget(request: DappRequest, context: DappRequestContext): void {
    const unprotected = this.unprotectedCallbackOf(request);

    if (unprotected !== undefined && unprotected !== context.unprotectedCallback) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'Where the answer goes changed after it was reviewed. Send the request again.');
    }
  }

  // callerPackage: Android's launching package (InjectSheetActivity), never a payload field.
  parseRequestUrl(url: string, callerPackage?: string): DappRequest {
    const request = parseDappRequestUrl(url);

    return callerPackage && PACKAGE_NAME_PATTERN.test(callerPackage) ? { ...request, callerPackage } : request;
  }

  // True when this request id from this origin was already approved or rejected.
  isProcessed(request: DappRequest): boolean {
    const key = processedKey(request);

    return this.processedRequests.has(key) || this.rejectedRequests.has(key);
  }

  // Answers a repeated request with the state of the first one: still processing, pending with its hash,
  // or the original outcome. Never asks for a new request, which could execute it twice.
  answerDuplicate(request: DappRequest): string | null {
    const key = processedKey(request);
    const record = this.processedRequests.get(key) ?? this.rejectedRequests.get(key) ?? { state: ProcessedDappRequestState.DONE };

    return answerUrl(request, reusedId(request, record) ? REUSED_ID : fromProcessed(record));
  }

  // The tx a finished sign-and-broadcast approval sent, for showing it in the app.
  broadcastOf(request: DappRequest): ProcessedDappRequest['tx'] {
    const record = this.processedRequests.get(processedKey(request));

    return record?.state === ProcessedDappRequestState.DONE && !reusedId(request, record) ? record.tx : undefined;
  }

  // Settles a tx left unconfirmed by an interrupted approval from the chain only; it is never sent again.
  async reconcile(request: DappRequest): Promise<void> {
    const key = processedKey(request);
    const record = this.processedRequests.get(key);
    const hash = record?.tx?.hash;
    const network = record?.chainId ? this.networkService.findByChainId(record.chainId) : undefined;
    const unsettled = (current: ProcessedDappRequest | undefined): boolean => !this.approving.has(key) && current?.tx?.hash === hash
      && (current?.state === ProcessedDappRequestState.IN_PROGRESS || current?.state === ProcessedDappRequestState.PENDING);

    if (!hash || !network || !unsettled(record)) {
      return;
    }

    const status = await this.transactionService.getTransactionStatus(hash, network).catch(() => 'pending' as const);

    // An approval may have settled it meanwhile.
    if (!unsettled(this.processedRequests.get(key))) {
      return;
    }

    const settled: ProcessedDappRequest = status === 'committed'
      ? { state: ProcessedDappRequestState.DONE, tx: { hash, committed: true } }
      : status === 'failed'
        ? { state: ProcessedDappRequestState.FAILED, error: { code: AppErrorCode.TRANSACTION_FAILED, message: 'The transaction failed on chain' } }
        : { state: ProcessedDappRequestState.PENDING, tx: { hash }, chainId: network.chainId, error: { code: AppErrorCode.TRANSACTION_PENDING, message: PENDING_MESSAGE } };

    // The record keeps naming the request that was signed, even when a reused id asked for this.
    this.processedRequests.set(key, record?.digest ? { ...settled, digest: record.digest } : settled);
  }

  resolveContext(request: DappRequest): DappRequestContext {
    const current = this.networkService.getCurrentNetwork();
    const network = request.chainId ? this.networkService.findByChainId(request.chainId) : current;

    if (!network) {
      throw new AppError(AppErrorCode.NETWORK_MISMATCH, `Network ${request.chainId} is not configured in Adena`);
    }

    // Refused before review, as a network problem: the request itself is fine.
    if (isBlockedRpcUrl(network.rpcUrl)) {
      throw new AppError(AppErrorCode.UNSUPPORTED_NETWORK, 'The selected network can\'t be used. Choose another network in Adena.');
    }

    const account = this.accountService.getCurrentAccount();

    if (!account) {
      throw new AppError(AppErrorCode.WALLET_NOT_FOUND, 'No account available');
    }

    if (isWatchAccount(account)) {
      throw new AppError(AppErrorCode.VIEW_ONLY_ACCOUNT, VIEW_ONLY_ACCOUNT_MESSAGE);
    }

    this.assertActive(request);

    // The message reaches the dApp, so it names no account.
    if (request.accountId !== undefined && request.accountId !== account.id) {
      throw new AppError(AppErrorCode.NOT_CONNECTED, 'This app is connected to another account. Switch to that account in Adena and try again.');
    }

    // Like the extension's checkEstablished: transactions need a prior connect from this origin
    // (and, on Android, the same launching package).
    if (request.method !== DappMethod.CONNECT && !this.connectedAppService.isConnected(request.callbackOrigin, account.id, request.callerPackage)) {
      // The message reaches the dApp, so it must not reveal the account name.
      throw new AppError(AppErrorCode.NOT_CONNECTED, `${request.callbackOrigin} is not connected to this account. Connect the app first.`);
    }

    const address = this.accountService.getAddress(account, network);

    if (request.method === DappMethod.SIGN_ARBITRARY) {
      assertSignable(request, network, address);
    }

    // Checked at review, so the user never approves something the Ledger cannot sign.
    if (isLedgerAccount(account) && request.method !== DappMethod.CONNECT) {
      assertLedgerSignable(request, network, this.canSignWithLedger());
    }

    const unprotectedCallback = this.reviewedUnprotectedCallbackOf(request);

    return { network, account, address, requiresNetworkSwitch: network.id !== current.id, ...(unprotectedCallback ? { unprotectedCallback } : {}) };
  }

  async prepareTransaction(request: DappTransactionRequest, context: DappRequestContext): Promise<PreparedDappTransaction> {
    const { account, network } = context;
    const draft = this.transactionService.createDraft(account, network, request.messages, request.memo);
    // A dApp fee is kept only in the network's fee token, so the review shows what is signed.
    const requestedCoin = request.gasFee ? parseCoin(request.gasFee) : null;
    const requestedFee = request.gasWanted && GAS_WANTED_PATTERN.test(request.gasWanted) && requestedCoin?.denom === network.feeToken.denom
      ? { gasWanted: request.gasWanted, gasFee: `${requestedCoin.amount}${requestedCoin.denom}` }
      : null;
    const summaries = (priced: TransactionDraft): MessageSummary[] => this.transactionService.describe(priced, network);
    // Runs before approval, so it must not sign: code-bearing messages fall back to the static gas table.
    const estimate = (): Promise<FeeEstimate> => this.transactionService.estimateFee(draft, account, network, { signing: false });
    // Only VM messages can lock storage; plain bank sends never do.
    const locksStorage = (draft.messages as { type?: unknown }[]).some(message => message.type !== GnoMessageType.BANK_MSG_SEND);
    const depositOf = (estimated: FeeEstimate | null): StorageDepositEstimate => {
      if (estimated && !estimated.storageDepositUnknown) {
        return { storageDeposit: estimated.storageDeposit ?? '0' };
      }

      return locksStorage ? { storageDepositUnknown: true } : { storageDeposit: '0' };
    };

    if (!requestedFee) {
      const estimated = await estimate();
      const priced = this.transactionService.applyFee(draft, estimated);

      return { draft: priced, summaries: summaries(priced), ...depositOf(estimated) };
    }

    const priced = { ...draft, fee: requestedFee };
    // The estimate informs the fee warning and the deposit; a failed estimate keeps the dApp's fee as before.
    const estimated = await estimate().catch(() => null);
    const estimatedFee = estimated ? this.transactionService.applyFee(draft, estimated).fee : null;

    return {
      draft: priced,
      summaries: summaries(priced),
      ...(estimatedFee && exceedsEstimate(requestedFee, estimatedFee) ? { estimatedFee } : {}),
      ...depositOf(estimated),
    };
  }

  // The fee token must cover the fee, the storage deposit (or a margin when unknown) and any of it the messages send.
  // Reads the balance only, so the review can run it again (e.g. after a top-up) without simulating again.
  async checkFunds(reviewed: ReviewedDappTransaction, { account, network, address }: DappRequestContext): Promise<void> {
    const { draft } = reviewed;
    const denom = network.feeToken.denom;
    const deposit = storageDepositOf(reviewed);
    const { net, peak } = spentIn(draft.messages, denom, address);
    // The deposit is locked with the last counted message, so a temporary debit earlier on only needs the rest of the peak.
    const spent = BigNumber.max(net, peak.minus(deposit ?? '0')).toFixed(0);
    const feeToken = getDefaultTokensFor(network).find(token => token.denom === denom);
    const transfer = feeToken && spent !== '0' ? { token: feeToken, amount: spent } : undefined;

    await this.transactionService.assertSufficientFunds(draft, account, network, transfer, deposit);
  }

  approveConnect(request: DappRequest, context: DappRequestContext): string | null {
    this.begin(request);

    try {
      this.connectedAppService.touch(request.callbackOrigin, request.dapp, context.account.id, context.network.id, request.callerPackage);
      return this.respond(request, {
        status: DappResponseStatus.SUCCESS,
        data: {
          address: context.address,
          publicKey: context.account.publicKey,
          chainId: context.network.chainId,
        },
      });
    }
    catch (error) {
      this.processedRequests.remove(processedKey(request));
      throw error;
    }
  }

  async approveSignArbitrary(request: DappSignArbitraryRequest, context: DappRequestContext): Promise<string | null> {
    const { account, network } = context;

    this.assertReviewedTarget(request, context);
    this.begin(request);

    try {
      this.connectedAppService.markUsed(request.callbackOrigin, account.id, network.id, request.callerPackage);
      const result = await this.transactionService.signArbitrary(account, network, {
        signer: request.signer,
        data: request.data,
        origin: request.callbackOrigin,
        purpose: request.purpose,
      });

      // A Ledger approval can take long; the request must still be valid when it is answered.
      if (isLedgerAccount(account)) {
        this.assertStillValid(request);
      }

      return this.respond(request, { status: DappResponseStatus.SUCCESS, data: { ...result } });
    }
    catch (error) {
      this.processedRequests.remove(processedKey(request));
      this.recordDeviceRejection(request, error);
      throw error;
    }
  }

  async approveTransaction(
    request: DappTransactionRequest,
    context: DappRequestContext,
    reviewed: ReviewedDappTransaction,
  ): Promise<string | null> {
    const { account, network } = context;
    const { draft } = reviewed;
    const key = processedKey(request);

    this.assertReviewedTarget(request, context);
    this.begin(request);
    this.approving.add(key);
    // Set once the tx is journaled for broadcast: from then on a failure is final for this request.
    let broadcasting = false;

    try {
      if (request.method === DappMethod.SIGN_TRANSACTION) {
        // Re-read right before signing: the balance may have changed since the review.
        await this.checkFunds(reviewed, context);
        this.connectedAppService.markUsed(request.callbackOrigin, account.id, network.id, request.callerPackage);

        // The balance read and a Ledger approval can both outlast the request; recheck at signing and before answering.
        const signed = await this.transactionService.sign(draft, account, network, undefined, () => this.assertStillValid(request));

        this.assertStillValid(request);

        return this.respond(request, { status: DappResponseStatus.SUCCESS, data: { signedTx: signed.encoded, address: context.address } });
      }

      // Earlier txs are otherwise settled only by the send screens, so check them on chain first. Anything still
      // unresolved, a failed check or a slow one keeps signAndBroadcast's PREVIOUS_TRANSACTION_PENDING guard.
      await settleWithin(this.transactionService.reconcilePending(account, network), DAPP_SETTLE_TIMEOUT_MS);
      // A record still pending (e.g. the wait above timed out) could be settled mid-read and leave a pre-settlement
      // balance, so refuse before reading; with none, nothing can clear during the read.
      this.transactionService.assertNoPendingBroadcast(account, network);
      // Read after the reconcile, so an earlier send that just committed is already out of the balance.
      await this.checkFunds(reviewed, context);
      this.connectedAppService.markUsed(request.callbackOrigin, account.id, network.id, request.callerPackage);
      // The checks may have taken a while; the request must still be valid when it is signed.
      this.assertStillValid(request);

      const result = await this.transactionService.signAndBroadcast(draft, account, network, {
        // Runs again after a Ledger signature, before anything is journaled or sent.
        ...(isLedgerAccount(account) && { beforeSign: (): void => this.assertStillValid(request) }),
        // Saved before the broadcast, so a restart mid-broadcast still answers with this hash.
        onSigned: (hash) => {
          this.mark(request, { state: ProcessedDappRequestState.IN_PROGRESS, tx: { hash }, chainId: network.chainId });
          broadcasting = true;
        },
      });

      return this.respond(request, { status: DappResponseStatus.SUCCESS, data: { ...result } });
    }
    catch (error) {
      // An unknown broadcast outcome keeps the mark with its hash, so the request cannot be broadcast again.
      if (error instanceof TransactionPendingError) {
        this.mark(request, { ...toProcessed(failure(error.code, error.message, { hash: error.hash })), chainId: network.chainId });
      }
      // A rejected broadcast (e.g. a DeliverTx failure) is the request's outcome; one before it sent nothing and may be retried.
      else if (broadcasting) {
        this.mark(request, toProcessed(failureOf(error)));
      }
      else {
        this.processedRequests.remove(key);
        this.recordDeviceRejection(request, error);
      }

      throw error;
    }
    finally {
      this.approving.delete(key);
    }
  }

  // The user's decision is final: a redelivered request gets the same rejection instead of a new prompt.
  reject(request: DappRequest): string | null {
    if (this.isProcessed(request)) {
      return this.answerDuplicate(request);
    }

    const response = failure(AppErrorCode.USER_REJECTED, 'User rejected the request');

    this.rejectedRequests.set(processedKey(request), recordOf(request, toProcessed(response)));
    return answerUrl(request, response);
  }

  fail(request: DappRequest, error: unknown): string | null {
    return this.answer(request, failureOf(error));
  }

  // Crashes (error boundaries) must not leak internal error text to the dApp.
  failUnexpected(request: DappRequest): string | null {
    return this.answer(request, UNEXPECTED);
  }

  // A rejection on the Ledger is the user's final answer, like Reject in Adena: the dApp hears it and a redelivered
  // request gets the same answer.
  private recordDeviceRejection(request: DappRequest, error: unknown): void {
    if (!isLedgerError(error, LedgerErrorKind.USER_REJECTED)) {
      return;
    }

    try {
      this.rejectedRequests.set(processedKey(request), recordOf(request, toProcessed(failure(AppErrorCode.USER_REJECTED, error.message))));
    }
    catch {
      // A full store only lets the request be asked again.
    }
  }

  // Marks the request in the shared store before signing, so another sheet or screen cannot approve it too.
  private begin(request: DappRequest): void {
    this.assertStillValid(request);

    if (this.isProcessed(request)) {
      throw duplicateRequest();
    }

    this.mark(request, { state: ProcessedDappRequestState.IN_PROGRESS });
  }

  private assertStillValid(request: DappRequest): void {
    // Checked again here: the request may have sat in review past its deadline.
    if (request.expiresAt !== undefined && request.expiresAt < this.now()) {
      throw new AppError(AppErrorCode.REQUEST_EXPIRED, 'This request has expired');
    }

    // Likewise its relay session may have ended while it waited.
    this.assertActive(request);
  }

  private mark(request: DappRequest, record: ProcessedDappRequest): void {
    this.processedRequests.set(processedKey(request), recordOf(request, record));
  }

  // The outcome of this service's own approval; it replaces the in-progress mark.
  private respond(request: DappRequest, response: ResponseBody): string | null {
    this.mark(request, toProcessed(response));
    return answerUrl(request, response);
  }

  // A rejection or failure must not overwrite a request another sheet is approving, or hide a pending hash.
  // One for a request that never reached approval ran nothing, so it is answered unrecorded and may be asked again.
  private answer(request: DappRequest, response: ResponseBody): string | null {
    if (this.isProcessed(request)) {
      return this.answerDuplicate(request);
    }

    if (toProcessed(response).tx) {
      try {
        this.mark(request, toProcessed(response));
      }
      catch {
        // A full store must not leave the dApp without its answer.
      }
    }

    return answerUrl(request, response);
  }
}
