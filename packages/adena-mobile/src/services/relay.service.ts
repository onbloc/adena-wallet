import { toBase64 } from '@cosmjs/encoding';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';

import { APP_CONFIG } from '../config/app';
import { AppError, AppErrorCode, isAppError } from '../core/errors';
import { DappRequestPayload, MAX_REQUEST_ID_LENGTH, parseDappRequestPayload } from '../deeplink/dapp-protocol';
import { ConnectedApp, DappConnectRequest, DappMethod, DappRequest, DappResponse, DappResponseStatus, DappTransactionRequest, EnqueueResult } from '../domain/dapp';
import { contentDigest, REUSED_ID_ERROR } from '../domain/request-content';
import { RelayClient, RelayClientErrorCode, RelayError, RelayInboundMessage } from '../infrastructure/relay/relay-client';
import {
  createRelayKeyPair,
  deriveSessionKey,
  openRelayMessage,
  RELAY_MAX_MESSAGE_CHARS,
  relayTopicOf,
  sealedRelayLength,
  sealRelayMessage,
} from '../relay/relay-crypto';
import {
  parseRelayCallbackUrl,
  parseRelayPairingUrl,
  parseRelayProposal,
  RELAY_SESSION_TTL_MS,
  relayCallbackTopic,
  relayCallbackUrl,
  RelayMessageType,
  relayMessageType,
  RelayPairing,
  RelayProposal,
  RelayTtl,
  responseTtl,
  sessionDeleteTtl,
} from '../relay/relay-protocol';
import { RelayOutboxEntry, RelaySession, RelaySessionRepository } from '../repositories/relay-session.repository';
import { randomBytes } from '../utils/id';
import { AccountService } from './account.service';
import { ConnectedAppService } from './connected-app.service';

// How long the wallet waits for the dApp's proposal after a pairing QR is scanned.
export const PROPOSAL_WAIT_MS = 20_000;
// Message ids remembered so a redelivered message is not handled twice.
const MAX_HANDLED_IDS = 200;

// Oldest sessions are ended beyond this; matches the push server's relay topic limit.
export const MAX_RELAY_SESSIONS = 20;
const RESET_NOTICE_MS = 3_000;
// Unsent answers kept at most; none outlives the request it answers.
const MAX_OUTBOX = 50;
// A refusal is given up on these rather than retried: a full store clears only as stored requests are acked.
const GIVE_UP_CODES = ['topic_full', 'storage_full'];
const RATE_LIMITED = 'rate_limited';
// Retrying cannot help these: the socket is closed (retried once it reconnects) or the message itself is refused.
const NO_RETRY_CODES: string[] = [RelayClientErrorCode.DISCONNECTED, 'invalid_argument'];
// Failure messages are bounded: some repeat what the dApp sent.
const MAX_ERROR_MESSAGE_LENGTH = 256;

// After rate_limited or a failed publish, stored answers are sent again after this, doubling up to the max.
export const RATE_LIMIT_RETRY_MS = 2_000;
const RATE_LIMIT_RETRY_MAX_MS = 60_000;

// Not sign-arbitrary: a session's origin is only what the app declared at pairing, so a proof bound to it could be
// replayed against the site it names.
const SESSION_METHODS: DappMethod[] = [DappMethod.SIGN_TRANSACTION, DappMethod.SIGN_AND_BROADCAST];

// What encoding adds over the request's own JSON: signer fields the wallet fills in, fee, signature, public key, framing.
const SIGNED_TX_OVERHEAD_BYTES = 2048;
// Longer than any bech32 address a signed response names.
const ADDRESS_PLACEHOLDER = 'a'.repeat(90);
const TOO_LARGE_MESSAGE = 'The signed transaction is too large to send back over the relay.';
const ANSWER_TOO_LARGE_MESSAGE = 'The answer is too large to send back over the relay.';

// Whether a sign-transaction answer fits one relay message. The encoded tx is never larger than the request's JSON
// for the same messages plus SIGNED_TX_OVERHEAD_BYTES, and it travels as base64 inside the base64 envelope.
export const signedResponseFits = (request: DappTransactionRequest): boolean => {
  const { requestId, messages, memo, gasWanted, gasFee } = request;
  const txBytes = utf8ToBytes(JSON.stringify({ messages, memo, gasWanted, gasFee })).length + SIGNED_TX_OVERHEAD_BYTES;
  const data = { signedTx: 'A'.repeat(4 * Math.ceil(txBytes / 3)), address: ADDRESS_PLACEHOLDER };

  return sealedRelayLength({ type: RelayMessageType.RESPONSE, id: requestId, response: { requestId, status: DappResponseStatus.SUCCESS, data } })
    <= RELAY_MAX_MESSAGE_CHARS;
};

// A pairing that could not be completed; unlike a session answer, nothing is sent later.
export class RelayPairingError extends AppError {
  constructor(options?: { cause?: unknown }) {
    super(AppErrorCode.NETWORK_ERROR, 'Could not connect to the app. Show a new QR code in the app and scan it again.', options);
  }
}

const bytesToBase64Url = (bytes: Uint8Array): string => toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const failure = (requestId: string, error: unknown): DappResponse => ({
  requestId,
  status: DappResponseStatus.FAILURE,
  error: isAppError(error)
    ? { code: error.code, message: error.message.slice(0, MAX_ERROR_MESSAGE_LENGTH) }
    : { code: AppErrorCode.INVALID_REQUEST, message: 'The request could not be read' },
});

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, index) => byte === b[index]);

const ackKey = (topic: string, requestId: string): string => `${topic}\n${requestId}`;

interface PendingPairing {
  pairing: RelayPairing;
  proposal?: RelayProposal;
  resolve?: (request: DappConnectRequest) => void;
  reject?: (error: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
}

export type RelayRequestHandler = (request: DappRequest) => EnqueueResult;

// 'retry' when the request could not be queued yet; queued requests await the user, refused ones are answered at once.
type SessionOutcome = 'done' | 'retry' | { reused: string; expiresAt?: number } | { queued: DappRequest } | { refused: DappResponse; expiresAt?: number };

// Beyond the cap, refusals go first so they never push out the result of a signature or broadcast.
const capOutbox = (entries: RelayOutboxEntry[]): RelayOutboxEntry[] => {
  const excess = entries.length - MAX_OUTBOX;

  if (excess <= 0) {
    return entries;
  }

  const evicted = entries.filter(entry => entry.refused).slice(0, excess);

  return entries.filter(entry => !evicted.includes(entry)).slice(-MAX_OUTBOX);
};

// Connects web dApps through the Adena relay: pairing from a scanned QR, then signing requests per session.
export class RelayService {
  private readonly pairings = new Map<string, PendingPairing>();
  private readonly handled: string[] = [];
  // Queued requests are acked once answered, so a restart before the user decides gets them again.
  private readonly unacked = new Map<string, { messageId: string; expiresAt?: number }>();
  // Content of queued requests by topic and id, stored with their answers.
  private readonly digests = new Map<string, string>();
  // Outbox entries being sent right now, so overlapping retries do not double-publish.
  private readonly sending = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private requestHandler: RelayRequestHandler | null = null;
  // The connection the latest connect approval created, if it created one; a pairing answer follows its approval directly.
  private createdConnection: ConnectedApp | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryDelay = RATE_LIMIT_RETRY_MS;
  // Stored answers are resent one at a time; a retry asked for meanwhile runs once the current one ends.
  private draining = false;
  private drainAgain = false;
  // Set by stop() and reset(): a publish that ends after them schedules no retry.
  private stopped = false;

  constructor(
    private readonly repository: RelaySessionRepository,
    private readonly client: RelayClient | null,
    private readonly connectedAppService: ConnectedAppService,
    private readonly accountService: AccountService,
    private readonly now: () => number = Date.now,
  ) {
    client?.onMessage(message => this.receive(message));
    connectedAppService.onRemoved(() => this.prune());
    connectedAppService.onConnected((app, created) => {
      this.createdConnection = created ? app : null;
    });
  }

  isAvailable(): boolean {
    return this.client !== null;
  }

  clientId(): string {
    const existing = this.repository.getClientId();

    if (existing) {
      return existing;
    }

    const created = bytesToHex(randomBytes(32));

    this.repository.setClientId(created);
    return created;
  }

  // Session topics the push registration should wake this device for.
  getTopics(): string[] {
    const now = this.now();

    return this.repository.getSessions().filter(session => session.expiresAt > now).map(session => session.topic);
  }

  setRequestHandler(handler: RelayRequestHandler | null): void {
    this.requestHandler = handler;
  }

  onSessionsChanged(listener: () => void): () => void {
    this.listeners.add(listener);
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  start(): void {
    this.stopped = false;
    this.prune();
    this.syncTopics();
    this.client?.start();
    this.retryAnswers();
  }

  stop(): void {
    this.stopped = true;
    this.clearRetry();
    this.client?.stop();
  }

  // A relay request may be answered only while its pairing is pending or its session is live and still on its account.
  assertActive(request: DappRequest): void {
    const topic = request.callbackUrl ? relayCallbackTopic(request.callbackUrl) : null;

    if (topic === null) {
      return;
    }

    const session = this.findSession(topic);
    const active = this.pairings.get(topic)?.proposal !== undefined || (session !== undefined && session.accountId === request.accountId);

    if (!active) {
      throw new AppError(AppErrorCode.NOT_CONNECTED, 'This app was disconnected from Adena. Connect it again to continue.');
    }
  }

  // True when approving a pairing for this app would end a session the account already has with it.
  hasLiveSession(origin: string, accountId: string): boolean {
    return this.repository.getSessions().some(session => session.origin === origin && session.accountId === accountId && session.expiresAt > this.now());
  }

  // Throws for a malformed or expired pairing link, before anything is sent.
  parsePairing(url: string): RelayPairing {
    return parseRelayPairingUrl(url, this.now());
  }

  // Resolves to the dApp's connect request once its proposal arrives over the relay.
  pair(url: string): Promise<DappConnectRequest> {
    const pairing = this.parsePairing(url);

    if (!this.client) {
      return Promise.reject(new AppError(AppErrorCode.NETWORK_ERROR, 'Connecting to web apps is not available yet.'));
    }

    this.dropPairing(pairing.topic, new AppError(AppErrorCode.DUPLICATE_REQUEST, 'This QR code was scanned again.'));

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.dropPairing(pairing.topic, new AppError(AppErrorCode.REQUEST_EXPIRED, 'The app did not respond. Show a new QR code and try again.'));
      }, Math.max(0, Math.min(PROPOSAL_WAIT_MS, pairing.expiresAt - this.now())));

      this.pairings.set(pairing.topic, { pairing, resolve, reject, timer });
      this.syncTopics();
    });
  }

  // Sends an answer built on relayCallbackUrl; false when the URL is not a relay answer.
  async handleCallback(url: string): Promise<boolean> {
    const parsed = parseRelayCallbackUrl(url);

    if (!parsed) {
      return false;
    }

    const { topic, response } = parsed;
    const pending = this.pairings.get(topic);

    if (pending?.proposal) {
      await this.answerPairing(pending, pending.proposal, response);
      return true;
    }

    const session = this.findSession(topic);

    if (!session) {
      this.ackRequest(topic, response.requestId);
      return true;
    }

    // An answer the relay would refuse is replaced by one it accepts, rather than retried for good.
    const fits = sealedRelayLength({ type: RelayMessageType.RESPONSE, id: response.requestId, response }) <= RELAY_MAX_MESSAGE_CHARS;
    const digest = this.digests.get(ackKey(topic, response.requestId));
    const expiresAt = this.unacked.get(ackKey(topic, response.requestId))?.expiresAt;
    const entry = {
      topic,
      response: fits ? response : failure(response.requestId, new AppError(AppErrorCode.INVALID_REQUEST, ANSWER_TOO_LARGE_MESSAGE)),
      createdAt: this.now(),
      ...(digest ? { digest } : {}),
      ...(expiresAt === undefined ? {} : { expiresAt }),
    };

    this.storeAnswer(entry);

    if (!this.waitForRetry()) {
      await this.deliverAnswer(session, entry);
    }

    return true;
  }

  // Factory reset: tells every connected app (briefly waited for) and forgets sessions and pending pairings.
  async reset(): Promise<void> {
    const sessions = this.repository.getSessions().filter(session => session.expiresAt > this.now());

    [...this.pairings.keys()].forEach(topic => this.dropPairing(topic, new AppError(AppErrorCode.USER_REJECTED, 'The wallet was reset.')));
    await Promise.race([
      Promise.allSettled(sessions.map(session => this.sendSessionDelete(session))),
      new Promise(resolve => setTimeout(resolve, RESET_NOTICE_MS)),
    ]);
    this.stopped = true;
    this.clearRetry();
    this.unacked.clear();
    this.digests.clear();
    this.repository.saveOutbox([]);
    this.saveSessions([]);
  }

  // Ends sessions that expired or whose app was disconnected; the dApp is told when it can still use them.
  prune(): void {
    const now = this.now();
    const sessions = this.repository.getSessions();
    const kept = sessions.filter(session => session.expiresAt > now && this.connectedAppService.isConnected(session.origin, session.accountId));

    if (kept.length === sessions.length) {
      return;
    }

    // The client keeps its socket open for these publishes even once no topic is left.
    sessions.filter(session => !kept.includes(session) && session.expiresAt > now).forEach((session) => {
      this.sendSessionDelete(session).catch(() => undefined);
    });
    this.saveSessions(kept);
  }

  private async answerPairing(pending: PendingPairing, proposal: RelayProposal, response: DappResponse): Promise<void> {
    const { pairing } = pending;
    const account = this.accountService.getCurrentAccount();
    // Taken before any await, while the approval of this answer is still the latest connect.
    const created = this.createdConnection;

    this.createdConnection = null;

    if (response.status !== DappResponseStatus.SUCCESS || !account) {
      // Anyone who saw the QR reads the pairing topic: an approval without an account is sent as a failure, never with its data.
      const answer = response.status === DappResponseStatus.SUCCESS
        ? failure(response.requestId, new AppError(AppErrorCode.WALLET_NOT_FOUND, 'No account available'))
        : response;

      this.dropPairing(pairing.topic);
      // Nothing was created; a dApp that cannot be told gives up at its own timeout.
      await this.publish(pairing.key, pairing.topic, { type: RelayMessageType.PAIR_RESPONSE, id: proposal.id, response: answer }, RelayTtl.PAIR_RESPONSE)
        .catch(() => undefined);
      return;
    }

    const { privateKey, publicKey } = createRelayKeyPair();
    const key = deriveSessionKey(privateKey, proposal.publicKey, pairing.key);
    const now = this.now();
    const session: RelaySession = {
      topic: relayTopicOf(key),
      key: bytesToHex(key),
      origin: proposal.origin,
      dapp: proposal.dapp,
      accountId: account.id,
      createdAt: now,
      expiresAt: now + RELAY_SESSION_TTL_MS,
    };
    const before = this.repository.getSessions();
    // A new pairing replaces the app's earlier session for this account; the oldest go beyond the limit.
    const others = before.filter(item => !(item.origin === session.origin && item.accountId === session.accountId));
    const kept = [...others].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_RELAY_SESSIONS - 1);
    const ended = before.filter(item => !kept.includes(item));

    // Subscribed before the dApp learns the key, so its first request cannot be missed; sessions it replaces stay
    // until the key is out. The session topic is added before the pairing topic goes, so the socket stays open.
    this.saveSessions([...before, session]);
    this.dropPairing(pairing.topic);

    try {
      // Anyone who saw the QR can read the pairing topic, so the account goes only over the session.
      await this.publish(pairing.key, pairing.topic, {
        type: RelayMessageType.PAIR_RESPONSE,
        id: proposal.id,
        response: { requestId: response.requestId, status: DappResponseStatus.SUCCESS },
        publicKey: bytesToBase64Url(publicKey),
        expiresAt: session.expiresAt,
      }, RelayTtl.PAIR_RESPONSE);
      await this.send(session, { type: RelayMessageType.RESPONSE, id: proposal.id, response }, RelayTtl.RESPONSE);
    }
    catch (error) {
      // The relay may have stored the key anyway, so the dApp is told to drop the session.
      this.sendSessionDelete(session).catch(() => undefined);
      this.saveSessions(this.repository.getSessions().filter(item => item.topic !== session.topic));

      if (created && created.origin === proposal.origin && created.accountId === account.id) {
        this.undoConnect(created);
      }

      throw new RelayPairingError({ cause: error });
    }

    this.saveSessions(this.repository.getSessions().filter(item => !ended.some(old => old.topic === item.topic)));
    ended.forEach(old => this.sendSessionDelete(old).catch(() => undefined));
  }

  private receive({ topic, messageId, message }: RelayInboundMessage): void {
    if (this.handled.includes(messageId)) {
      const waiting = [...this.unacked].find(([, item]) => item.messageId === messageId)?.[0];

      // A request still waiting for the user is acked when answered; one already answered gets its answer again.
      if (waiting === undefined) {
        this.client?.ack(topic, messageId);
      }
      else {
        this.retryAnswers();
      }

      return;
    }

    const pending = this.pairings.get(topic);
    const session = pending ? undefined : this.findSession(topic);
    const key = pending ? pending.pairing.key : session ? hexToBytes(session.key) : null;
    let body: unknown;

    try {
      body = key ? openRelayMessage(key, message) : undefined;
    }
    catch {
      body = undefined;
    }

    if (pending) {
      this.receiveProposal(pending, body);
    }
    else if (session) {
      const requestId = relayMessageType(body) === RelayMessageType.REQUEST ? (body as { id?: unknown }).id : undefined;

      // Answered before a restart or a lost connection: the stored answer is sent instead of asking again.
      const stored = typeof requestId === 'string'
        ? this.repository.getOutbox().find(item => item.topic === topic && item.response.requestId === requestId)
        : undefined;

      if (typeof requestId === 'string' && stored) {
        if (this.reusesId(session, body, stored.digest)) {
          this.refuseReused(session, messageId, requestId, (body as { expiresAt?: number }).expiresAt);
          return;
        }

        this.remember(messageId);

        // Another message with this id already waits for the answer; this one is a duplicate.
        if (this.unacked.has(ackKey(topic, requestId))) {
          this.client?.ack(topic, messageId);
        }
        else {
          this.unacked.set(ackKey(topic, requestId), { messageId });
        }

        this.retryAnswers();
        return;
      }

      // Acked before the session goes, while its topic still keeps the connection.
      if (relayMessageType(body) === RelayMessageType.SESSION_DELETE) {
        this.remember(messageId);
        this.client?.ack(topic, messageId);
        this.receiveSessionMessage(session, body);
        return;
      }

      const outcome = this.receiveSessionMessage(session, body);

      // Left unacked so the relay delivers it again once a request can be queued.
      if (outcome === 'retry') {
        return;
      }

      if (typeof outcome !== 'string' && 'reused' in outcome) {
        this.refuseReused(session, messageId, outcome.reused, outcome.expiresAt);
        return;
      }

      if (outcome !== 'done') {
        this.remember(messageId);

        if ('queued' in outcome) {
          // The dApp sent a waiting request again: the first message stays the one acked with the answer.
          if (this.unacked.has(ackKey(topic, outcome.queued.requestId))) {
            this.client?.ack(topic, messageId);
          }
          else {
            this.unacked.set(ackKey(topic, outcome.queued.requestId), { messageId, expiresAt: outcome.queued.expiresAt });
          }
        }
        else {
          this.refuse(session, messageId, outcome.refused, outcome.expiresAt);
        }

        return;
      }
    }

    this.remember(messageId);
    this.client?.ack(topic, messageId);
  }

  private receiveProposal(pending: PendingPairing, body: unknown): void {
    if (relayMessageType(body) !== RelayMessageType.PAIR_PROPOSAL || pending.proposal || !pending.resolve) {
      return;
    }

    const { pairing, resolve, reject } = pending;

    clearTimeout(pending.timer);

    try {
      const proposal = parseRelayProposal(body, this.now());

      if (!sameBytes(proposal.publicKey, pairing.peerPublicKey)) {
        throw new AppError(AppErrorCode.INVALID_REQUEST, 'The connection request does not match the QR code.');
      }

      const expiresAt = Math.min(proposal.expiresAt, pairing.expiresAt);

      // Kept until answered, or dropped when the proposal expires unanswered.
      this.pairings.set(pairing.topic, {
        pairing,
        proposal,
        timer: setTimeout(() => this.dropPairing(pairing.topic), Math.max(0, expiresAt - this.now())),
      });
      resolve({
        requestId: proposal.id,
        method: DappMethod.CONNECT,
        callbackUrl: relayCallbackUrl(pairing.topic),
        callbackOrigin: proposal.origin,
        dapp: proposal.dapp,
        ...(proposal.chainId ? { chainId: proposal.chainId } : {}),
        expiresAt,
        receivedAt: this.now(),
      });
    }
    catch (error) {
      this.dropPairing(pairing.topic);
      reject?.(error instanceof Error ? error : new AppError(AppErrorCode.INVALID_REQUEST, 'Invalid connection request'));
    }
  }

  private receiveSessionMessage(session: RelaySession, body: unknown): SessionOutcome {
    const type = relayMessageType(body);

    if (type === RelayMessageType.SESSION_DELETE) {
      this.saveSessions(this.repository.getSessions().filter(item => item.topic !== session.topic));
      return 'done';
    }

    if (type !== RelayMessageType.REQUEST) {
      return 'done';
    }

    const message = body as Record<string, unknown>;
    // Only an id that passes validation is repeated in a refusal; a request without one is acked unanswered.
    const requestId = typeof message.id === 'string' && message.id.length > 0 && message.id.length <= MAX_REQUEST_ID_LENGTH ? message.id : undefined;
    let request: DappRequest;

    try {
      request = this.parseSessionRequest(session, message);
    }
    catch (error) {
      return requestId ? { refused: failure(requestId, error) } : 'done';
    }

    if (!this.requestHandler) {
      return 'retry';
    }

    const result = this.requestHandler(request);

    if (result === 'conflict') {
      return { reused: request.requestId, expiresAt: request.expiresAt };
    }

    if (result === 'full') {
      const busy = new AppError(AppErrorCode.REQUEST_IN_PROGRESS, 'Too many requests are waiting in Adena. Try again later.');

      return { refused: failure(request.requestId, busy), expiresAt: request.expiresAt };
    }

    const digest = contentDigest(request);

    if (digest) {
      this.digests.set(ackKey(session.topic, request.requestId), digest);
    }

    return { queued: request };
  }

  private parseSessionRequest(session: RelaySession, message: Record<string, unknown>): DappRequest {
    if (!SESSION_METHODS.includes(message.method as DappMethod)) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'Unsupported method');
    }

    // Same bound as a deep link payload.
    if (JSON.stringify(message).length > APP_CONFIG.dappRequestMaxBytes) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'payload is too large');
    }

    const request: DappRequest = {
      ...parseDappRequestPayload({
        version: 1,
        id: message.id as string,
        method: message.method as DappMethod,
        dapp: session.dapp,
        chainId: message.chainId as string | undefined,
        expiresAt: message.expiresAt as number | undefined,
        params: message.params as DappRequestPayload['params'],
      }, { now: this.now(), origin: session.origin }),
      callbackUrl: relayCallbackUrl(session.topic),
      accountId: session.accountId,
    };

    // Refused before the user is asked, not after signing.
    if (request.method === DappMethod.SIGN_TRANSACTION && !signedResponseFits(request)) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, TOO_LARGE_MESSAGE);
    }

    return request;
  }

  // A message that cannot be parsed (e.g. an expired retry) is not told apart and gets the stored answer.
  private reusesId(session: RelaySession, body: unknown, digest: string | undefined): boolean {
    if (digest === undefined) {
      return false;
    }

    try {
      return contentDigest(this.parseSessionRequest(session, body as Record<string, unknown>)) !== digest;
    }
    catch {
      return false;
    }
  }

  // Sent directly: the refusal queue and the outbox are keyed by the id, which belongs to the first request.
  private refuseReused(session: RelaySession, messageId: string, requestId: string, expiresAt?: number): void {
    const response: DappResponse = { requestId, status: DappResponseStatus.FAILURE, error: REUSED_ID_ERROR };

    this.send(session, { type: RelayMessageType.RESPONSE, id: requestId, response }, responseTtl(expiresAt, this.now()))
      .then(() => {
        this.remember(messageId);
        this.client?.ack(session.topic, messageId);
      })
      .catch(() => undefined);
  }

  // A refusal goes through the outbox like any answer, so the request is acked only once the refusal is sent.
  private refuse(session: RelaySession, messageId: string, response: DappResponse, expiresAt?: number): void {
    const key = ackKey(session.topic, response.requestId);

    // A request with this id still waits for the user; its answer covers this one.
    if (this.unacked.has(key)) {
      this.client?.ack(session.topic, messageId);
      return;
    }

    // A refusal the relay could not carry is never stored, or it would be retried for good.
    if (sealedRelayLength({ type: RelayMessageType.RESPONSE, id: response.requestId, response }) > RELAY_MAX_MESSAGE_CHARS) {
      this.client?.ack(session.topic, messageId);
      return;
    }

    const entry = { topic: session.topic, response, createdAt: this.now(), ...(expiresAt === undefined ? {} : { expiresAt }), refused: true };

    this.unacked.set(key, { messageId });

    if (this.storeAnswer(entry) && !this.waitForRetry()) {
      this.deliverAnswer(session, entry).catch(() => undefined);
    }
  }

  // Removes the connection a failed pairing's approval created, unless something used or refreshed it meanwhile.
  private undoConnect(created: ConnectedApp): void {
    const current = this.connectedAppService.getConnectedApps().find(app => app.origin === created.origin && app.accountId === created.accountId
      && app.networkId === created.networkId && app.callerPackage === created.callerPackage);

    if (current && current.callerPackage === undefined && current.lastUsedAt === created.lastUsedAt) {
      this.connectedAppService.remove(current.origin, current.accountId, current.networkId);
    }
  }

  private dropPairing(topic: string, error?: Error): void {
    const pending = this.pairings.get(topic);

    if (!pending) {
      return;
    }

    clearTimeout(pending.timer);
    this.pairings.delete(topic);

    if (error) {
      pending.reject?.(error);
    }

    this.syncTopics();
  }

  private findSession(topic: string): RelaySession | undefined {
    return this.repository.getSessions().find(session => session.topic === topic && session.expiresAt > this.now());
  }

  private saveSessions(sessions: RelaySession[]): void {
    this.repository.saveSessions(sessions);
    this.syncTopics();
    this.listeners.forEach(listener => listener());
  }

  private syncTopics(): void {
    this.client?.setTopics([...this.pairings.keys(), ...this.getTopics()]);
  }

  private otherAnswers(topic: string, requestId: string): RelayOutboxEntry[] {
    return this.repository.getOutbox().filter(item => !(item.topic === topic && item.response.requestId === requestId));
  }

  // Kept before sending: a lost connection must not lose an answer, least of all the result of a signature or broadcast.
  // False when the outbox is full of wallet results and the entry, a refusal, was given up at once.
  private storeAnswer(entry: RelayOutboxEntry): boolean {
    const all = [...this.otherAnswers(entry.topic, entry.response.requestId), entry];
    const kept = capOutbox(all);

    this.repository.saveOutbox(kept);
    this.giveUpRefusals(all.filter(item => !kept.includes(item)));
    return kept.includes(entry);
  }

  // A refusal no longer kept is not sent; its request is acked so it neither holds a topic slot nor looks pending.
  private giveUpRefusals(dropped: RelayOutboxEntry[]): void {
    dropped.filter(entry => entry.refused).forEach(entry => this.ackRequest(entry.topic, entry.response.requestId));
  }

  // Sends an answer and only then forgets it and acks the request it answers.
  private async deliverAnswer(session: RelaySession, entry: RelayOutboxEntry): Promise<void> {
    const key = ackKey(entry.topic, entry.response.requestId);

    if (this.sending.has(key)) {
      return;
    }

    this.sending.add(key);

    try {
      await this.send(session, { type: RelayMessageType.RESPONSE, id: entry.response.requestId, response: entry.response }, responseTtl(entry.expiresAt, this.now()));
      this.repository.saveOutbox(this.otherAnswers(entry.topic, entry.response.requestId));
      this.ackRequest(entry.topic, entry.response.requestId);
      this.retryDelay = RATE_LIMIT_RETRY_MS;

      // The limit cleared: what waited for the retry goes now.
      if (this.retryTimer) {
        this.clearRetry();
        this.retryAnswers();
      }
    }
    catch (error) {
      if (entry.refused && error instanceof RelayError && GIVE_UP_CODES.includes(error.code)) {
        this.repository.saveOutbox(this.otherAnswers(entry.topic, entry.response.requestId));
        this.giveUpRefusals([entry]);
      }

      // Acking frees no publish budget, and a timed-out call may succeed later: the answer stays and is sent again.
      if (error instanceof RelayError && !NO_RETRY_CODES.includes(error.code)) {
        this.scheduleRetry();
      }

      throw error;
    }
    finally {
      this.sending.delete(key);
    }
  }

  // Resends stored answers; drops those whose session ended or whose request can no longer be waited for.
  private retryAnswers(): void {
    const outbox = this.repository.getOutbox();
    const live = outbox.filter(entry => this.findSession(entry.topic) && entry.createdAt + APP_CONFIG.dappRequestTtlMs > this.now());

    if (live.length !== outbox.length) {
      this.repository.saveOutbox(live);
      this.giveUpRefusals(outbox.filter(entry => !live.includes(entry)));
    }

    // A pending retry keeps its back-off; it sends everything stored once it fires.
    if (this.retryTimer) {
      return;
    }

    if (this.draining) {
      this.drainAgain = true;
      return;
    }

    this.draining = true;
    this.drain().catch(() => undefined);
  }

  // While rate limited or resending, a new answer is only stored: the retry sends wallet results first.
  private waitForRetry(): boolean {
    if (this.draining) {
      this.drainAgain = true;
    }

    return this.retryTimer !== null || this.draining;
  }

  // Sends stored answers in turn, wallet results first; stops at a rate limit (which schedules the next try) or a closed socket.
  private async drain(): Promise<void> {
    try {
      do {
        this.drainAgain = false;

        // A refusal waits for its request to be delivered again: sent first, the request would arrive unanswered and be
        // asked anew. Wallet results go at once; a request already answered is caught as processed.
        const live = this.repository.getOutbox().filter(entry => this.findSession(entry.topic));
        const results = live.filter(entry => !entry.refused);
        const refusals = live.filter(entry => entry.refused && this.unacked.has(ackKey(entry.topic, entry.response.requestId)));

        for (const entry of [...results, ...refusals]) {
          // Read again: an answer sent, given up or replaced since the list was taken is skipped.
          const current = this.repository.getOutbox().find(item => item.topic === entry.topic
            && item.response.requestId === entry.response.requestId && item.createdAt === entry.createdAt);
          const session = this.findSession(entry.topic);

          if (!current || !session || (current.refused && !this.unacked.has(ackKey(current.topic, current.response.requestId)))) {
            continue;
          }

          try {
            await this.deliverAnswer(session, current);
          }
          catch (error) {
            // Another answer would hit the same limit or closed socket; one that only timed out lets the rest go on.
            if (error instanceof RelayError && (error.code === RATE_LIMITED || error.code === RelayClientErrorCode.DISCONNECTED)) {
              return;
            }
          }
        }
      } while (this.drainAgain);
    }
    finally {
      // Cleared in the same turn the loop ends, so an answer stored after it is sent directly.
      this.draining = false;
    }
  }

  private scheduleRetry(): void {
    if (this.retryTimer || this.stopped) {
      return;
    }

    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.retryAnswers();
    }, this.retryDelay);
    this.retryDelay = Math.min(this.retryDelay * 2, RATE_LIMIT_RETRY_MAX_MS);
  }

  private clearRetry(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }

    this.retryDelay = RATE_LIMIT_RETRY_MS;
  }

  private ackRequest(topic: string, requestId: string): void {
    const waiting = this.unacked.get(ackKey(topic, requestId));

    if (waiting) {
      this.unacked.delete(ackKey(topic, requestId));
      this.client?.ack(topic, waiting.messageId);
    }
  }

  // An expired session gets no notice: the dApp ends it by itself, at most the clock skew later.
  private sendSessionDelete(session: RelaySession): Promise<void> {
    const now = this.now();

    if (session.expiresAt <= now) {
      return Promise.resolve();
    }

    return this.send(session, { type: RelayMessageType.SESSION_DELETE, id: bytesToHex(randomBytes(16)) }, sessionDeleteTtl(session.expiresAt, now));
  }

  private send(session: RelaySession, body: Record<string, unknown>, ttl: number): Promise<void> {
    return this.publish(hexToBytes(session.key), session.topic, body, ttl);
  }

  private async publish(key: Uint8Array, topic: string, body: Record<string, unknown>, ttl: number): Promise<void> {
    if (!this.client) {
      throw new AppError(AppErrorCode.NETWORK_ERROR, 'Connecting to web apps is not available yet.');
    }

    await this.client.publish(topic, sealRelayMessage(key, body), { ttl });
  }

  private remember(messageId: string): void {
    this.handled.push(messageId);

    if (this.handled.length > MAX_HANDLED_IDS) {
      this.handled.shift();
    }
  }
}
