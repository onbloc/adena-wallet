import { toBase64 } from '@cosmjs/encoding';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';

import { AppError, AppErrorCode, isAppError } from '../core/errors';
import { DappRequestPayload, parseDappRequestPayload } from '../deeplink/dapp-protocol';
import { DappConnectRequest, DappMethod, DappRequest, DappResponse, DappResponseStatus } from '../domain/dapp';
import { RelayClient, RelayInboundMessage } from '../infrastructure/relay/relay-client';
import {
  createRelayKeyPair,
  deriveSessionKey,
  openRelayMessage,
  relayTopicOf,
  sealRelayMessage,
} from '../relay/relay-crypto';
import {
  parseRelayCallbackUrl,
  parseRelayPairingUrl,
  parseRelayProposal,
  RELAY_SESSION_TTL_MS,
  relayCallbackUrl,
  RelayMessageType,
  relayMessageType,
  RelayPairing,
  RelayProposal,
  RelayTtl,
} from '../relay/relay-protocol';
import { RelaySession, RelaySessionRepository } from '../repositories/relay-session.repository';
import { randomBytes } from '../utils/id';
import { AccountService } from './account.service';
import { ConnectedAppService } from './connected-app.service';

// How long the wallet waits for the dApp's proposal after a pairing QR is scanned.
export const PROPOSAL_WAIT_MS = 20_000;
// Message ids remembered so a redelivered message is not handled twice.
const MAX_HANDLED_IDS = 200;

const SESSION_METHODS: DappMethod[] = [DappMethod.SIGN_TRANSACTION, DappMethod.SIGN_AND_BROADCAST];

const bytesToBase64Url = (bytes: Uint8Array): string => toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const failure = (requestId: string, error: unknown): DappResponse => ({
  requestId,
  status: DappResponseStatus.FAILURE,
  error: isAppError(error)
    ? { code: error.code, message: error.message }
    : { code: AppErrorCode.INVALID_REQUEST, message: 'The request could not be read' },
});

interface PendingPairing {
  pairing: RelayPairing;
  proposal?: RelayProposal;
  resolve?: (request: DappConnectRequest) => void;
  reject?: (error: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
}

// Returns false when the request could not be queued.
export type RelayRequestHandler = (request: DappRequest) => boolean;

// Connects web dApps through the Adena relay: pairing from a scanned QR, then signing requests per session.
export class RelayService {
  private readonly pairings = new Map<string, PendingPairing>();
  private readonly handled: string[] = [];
  private readonly listeners = new Set<() => void>();
  private requestHandler: RelayRequestHandler | null = null;

  constructor(
    private readonly repository: RelaySessionRepository,
    private readonly client: RelayClient | null,
    private readonly connectedAppService: ConnectedAppService,
    private readonly accountService: AccountService,
    private readonly now: () => number = Date.now,
  ) {
    client?.onMessage(message => this.receive(message));
    connectedAppService.onRemoved(() => this.prune());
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
    this.prune();
    this.syncTopics();
    this.client?.start();
  }

  stop(): void {
    this.client?.stop();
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
      await this.answerPairing(pending.pairing, pending.proposal, response);
      return true;
    }

    const session = this.findSession(topic);

    if (session) {
      await this.send(session, { type: RelayMessageType.RESPONSE, id: response.requestId, response }, RelayTtl.RESPONSE);
    }

    return true;
  }

  // Ends sessions that expired or whose app was disconnected; the dApp is told when it can still use them.
  prune(): void {
    const now = this.now();
    const sessions = this.repository.getSessions();
    const kept = sessions.filter(session => session.expiresAt > now && this.connectedAppService.isConnected(session.origin, session.accountId));

    if (kept.length === sessions.length) {
      return;
    }

    sessions.filter(session => !kept.includes(session) && session.expiresAt > now).forEach((session) => {
      this.send(session, { type: RelayMessageType.SESSION_DELETE, id: bytesToHex(randomBytes(16)) }, RelayTtl.SESSION_DELETE).catch(() => undefined);
    });
    this.saveSessions(kept);
  }

  private async answerPairing(pairing: RelayPairing, proposal: RelayProposal, response: DappResponse): Promise<void> {
    const account = this.accountService.getCurrentAccount();

    if (response.status !== DappResponseStatus.SUCCESS || !account) {
      this.dropPairing(pairing.topic);
      await this.publish(pairing.key, pairing.topic, { type: RelayMessageType.PAIR_RESPONSE, id: proposal.id, response }, RelayTtl.PAIR_RESPONSE);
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
    // A new pairing replaces the app's earlier session for this account.
    const replaced = this.repository.getSessions().filter(item => item.origin === session.origin && item.accountId === session.accountId);

    // Subscribed before the dApp learns the key, so its first request cannot be missed. The session topic is
    // added before the pairing topic goes, so the connection is never left without topics and closed.
    this.saveSessions([...this.repository.getSessions().filter(item => !replaced.includes(item)), session]);
    this.dropPairing(pairing.topic);

    try {
      await this.publish(pairing.key, pairing.topic, {
        type: RelayMessageType.PAIR_RESPONSE,
        id: proposal.id,
        response,
        publicKey: bytesToBase64Url(publicKey),
        expiresAt: session.expiresAt,
      }, RelayTtl.PAIR_RESPONSE);
    }
    catch (error) {
      this.saveSessions(this.repository.getSessions().filter(item => item.topic !== session.topic));
      throw error;
    }

    replaced.forEach((old) => {
      this.send(old, { type: RelayMessageType.SESSION_DELETE, id: bytesToHex(randomBytes(16)) }, RelayTtl.SESSION_DELETE).catch(() => undefined);
    });
  }

  private receive({ topic, messageId, message }: RelayInboundMessage): void {
    if (this.handled.includes(messageId)) {
      this.client?.ack(topic, messageId);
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
    else if (session && !this.receiveSessionMessage(session, body)) {
      // Left unacked so the relay delivers it again once a request can be queued.
      return;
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

  // False when the request is valid but could not be queued yet.
  private receiveSessionMessage(session: RelaySession, body: unknown): boolean {
    const type = relayMessageType(body);

    if (type === RelayMessageType.SESSION_DELETE) {
      this.saveSessions(this.repository.getSessions().filter(item => item.topic !== session.topic));
      return true;
    }

    if (type !== RelayMessageType.REQUEST) {
      return true;
    }

    const message = body as Record<string, unknown>;
    const requestId = typeof message.id === 'string' ? message.id : undefined;
    let request: DappRequest;

    try {
      if (!SESSION_METHODS.includes(message.method as DappMethod)) {
        throw new AppError(AppErrorCode.INVALID_REQUEST, `Unsupported method ${String(message.method)}`);
      }

      request = {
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
      };
    }
    catch (error) {
      if (requestId) {
        this.send(session, { type: RelayMessageType.RESPONSE, id: requestId, response: failure(requestId, error) }, RelayTtl.RESPONSE).catch(() => undefined);
      }

      return true;
    }

    if (!this.requestHandler) {
      return false;
    }

    if (!this.requestHandler(request)) {
      const busy = new AppError(AppErrorCode.REQUEST_IN_PROGRESS, 'Too many requests are waiting in Adena. Try again later.');

      this.send(session, { type: RelayMessageType.RESPONSE, id: request.requestId, response: failure(request.requestId, busy) }, RelayTtl.RESPONSE).catch(() => undefined);
    }

    return true;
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
