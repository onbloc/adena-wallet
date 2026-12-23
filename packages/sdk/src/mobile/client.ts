import {
  base64UrlToBytes,
  buildPairingUri,
  bytesToBase64Url,
  bytesToHex,
  createRelayKeyPair,
  deriveSessionKey,
  hexToBytes,
  OPEN_WALLET_URI,
  openRelayMessage,
  PAIRING_MAX_AGE_MS,
  type PairProposal,
  parseWalletMessage,
  randomKey,
  RELAY_CLOCK_SKEW_MS,
  RELAY_MAX_MESSAGE_CHARS,
  RELAY_SESSION_TTL_MS,
  RelayMessageType,
  type RelayRequest,
  relayTopicOf,
  REQUEST_MAX_AGE_MS,
  REQUEST_MAX_CHARS,
  RequestMethod,
  sealRelayMessage,
  sessionDeleteTtl,
  type SignArbitraryParams,
  type TransactionParams,
  ttlUntil,
  type WalletMessage,
  type WalletResponse,
} from '@adena-wallet/protocol/connect';

import { isMobileBrowser, openLink } from './environment';
import { AdenaMobileError, AdenaMobileErrorCode, errorOf } from './errors';
import { RelayClient, RelayError, type RelayInboundMessage } from './relay-client';
import { browserStorage, type MobileStorage, readJson, writeJson } from './storage';
import type {
  AdenaMobileOptions,
  ConnectOptions,
  MobileAccount,
  MobileState,
  RequestOptions,
  ResumedAnswerListener,
  SignAndBroadcastResult,
  SignArbitraryResult,
  SignTransactionResult,
} from './types';

/** Relay of released wallets. */
export const ADENA_RELAY_URL = 'wss://relay.adena.app';
/** Relay of the wallet's debug and QA builds. */
export const ADENA_DEV_RELAY_URL = 'wss://dev-relay.adena.app';

const DEFAULT_REQUEST_AGE_MS = 5 * 60 * 1000;
// The wallet measures the limit with its own clock.
const LONGEST_REQUEST_AGE_MS = REQUEST_MAX_AGE_MS - RELAY_CLOCK_SKEW_MS;
// An answer given at the last moment is still on its way when the deadline passes; a broadcast takes a few blocks.
const PAIRING_GRACE_MS = 15 * 1000;
const REQUEST_GRACE_MS = 60 * 1000;
// Time a page that was reloaded or suspended has to fetch the answers that came meanwhile.
const CATCH_UP_MS = 15 * 1000;
// Hidden for less than this, a page keeps its socket.
const SUSPEND_MS = 2 * 1000;
const MAX_SEEN = 200;
const MIN_RETRY_MS = 5 * 1000;
const MAX_RETRY_MS = 5 * 60 * 1000;

const StorageKey = {
  CLIENT: 'adena:mobile:v1:client',
  SESSION: 'adena:mobile:v1:session',
  PAIRING: 'adena:mobile:v1:pairing',
  CANCELED: 'adena:mobile:v1:canceled',
  REQUESTS: 'adena:mobile:v1:requests',
  ENDING: 'adena:mobile:v1:ending',
} as const;

interface SessionKey {
  topic: string;
  key: string;
  expiresAt: number;
}

// A session over for the page that the wallet still has to be told about.
interface StoredEnding extends SessionKey {
  relayUrl: string;
}

interface StoredSession extends SessionKey {
  relayUrl: string;
  sameDevice: boolean;
  address: string;
  publicKey?: string;
  chainId: string;
}

interface StoredPairing {
  // Proposal id; the wallet's answers repeat it.
  id: string;
  relayUrl: string;
  topic: string;
  pairingKey: string;
  privateKey: string;
  uri: string;
  chainId?: string;
  sameDevice: boolean;
  expiresAt: number;
  // The relay holds the proposal, so the wallet can be asked.
  ready: boolean;
  // Set once the wallet approved; the account follows on this session.
  session?: SessionKey;
}

interface StoredRequest {
  id: string;
  topic: string;
  method: RequestMethod;
  expiresAt: number;
  sent: boolean;
  // The encrypted message, until the relay confirmed it: a reloaded page sends it again.
  sealed?: string;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
}

const defer = <T>(): Deferred<T> => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });

  // The caller awaits it only after the message is sent; a rejection before that is not unhandled.
  promise.catch(() => undefined);
  return { promise, resolve, reject };
};

// An error in the page's own code must not cost it a session or an answer.
const callPage = (call: () => void): void => {
  try {
    call();
  }
  catch (error) {
    console.error(error);
  }
};

const DISCONNECTED: MobileState = { status: 'disconnected', account: null, pairing: null, requests: [], walletLink: null };

const accountOf = ({ address, publicKey, chainId, expiresAt }: StoredSession): MobileAccount =>
  ({ address, ...(publicKey ? { publicKey } : {}), chainId, expiresAt });

/**
 * Connects a web page to Adena Mobile and asks it to sign.
 *
 * On a computer the user scans `state.pairing.uri` as a QR code. On the phone that has the wallet the SDK opens Adena
 * by itself; the answer comes back over the relay, so the page is neither left nor reloaded.
 */
export class AdenaMobile {
  private state: MobileState = DISCONNECTED;
  private session: StoredSession | null = null;
  private pairing: StoredPairing | null = null;
  private requests: StoredRequest[] = [];
  // Canceled here, but the wallet may still approve them: such a session is ended at once.
  private canceled: StoredPairing[] = [];
  private catchUpUntil = 0;
  // When the running timer is due.
  private wakeAt: number | null = null;
  private readonly ending = new Map<string, Promise<boolean>>();
  private endingTimer: ReturnType<typeof setTimeout> | null = null;
  private endingDelay = MIN_RETRY_MS;
  private connecting: Deferred<MobileAccount> | null = null;
  private readonly waiting = new Map<string, Deferred<WalletResponse>>();
  private readonly listeners = new Set<(state: MobileState) => void>();
  private readonly resumedListeners = new Set<ResumedAnswerListener>();
  private readonly seen: string[] = [];
  private shared!: MobileStorage;
  private tab!: MobileStorage;
  private relay: RelayClient | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopListening: (() => void) | null = null;
  private readonly relayUrl: string;

  constructor(private readonly options: AdenaMobileOptions) {
    this.relayUrl = options.relayUrl ?? ADENA_RELAY_URL;
  }

  /** Restores the session of an earlier visit. Call it in the browser once the page has loaded; the other methods call it too. */
  start(): void {
    if (this.relay) {
      return;
    }

    this.shared = this.options.storage ?? browserStorage('localStorage');
    this.tab = this.options.tabStorage ?? browserStorage('sessionStorage');
    this.relay = new RelayClient(this.relayUrl, this.clientId(), message => this.receive(message), this.options.createSocket);
    this.session = this.readSession();

    const pairing = readJson<StoredPairing>(this.tab, StorageKey.PAIRING);

    // One not on the relay yet died with the page that was sending it.
    this.pairing = pairing?.relayUrl === this.relayUrl && pairing.ready ? pairing : null;
    this.requests = (readJson<StoredRequest[]>(this.tab, StorageKey.REQUESTS) ?? []).filter(request => request.topic === this.session?.topic);
    this.canceled = (readJson<StoredPairing[]>(this.tab, StorageKey.CANCELED) ?? []).filter(({ relayUrl }) => relayUrl === this.relayUrl);
    this.catchUpUntil = Date.now() + CATCH_UP_MS;
    this.stopListening = this.listen();
    this.update();
    this.sendEndings().catch(() => undefined);
    this.requests.forEach(request => this.sendRequest(request, true).catch(() => undefined));
  }

  /** Closes the connection to the relay and forgets nothing: `start` picks the session up again. */
  stop(): void {
    if (!this.relay) {
      return;
    }

    this.stopListening?.();
    this.stopListening = null;
    this.relay.close();
    this.relay = null;
    this.canceled = [];

    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    if (this.endingTimer) {
      clearTimeout(this.endingTimer);
      this.endingTimer = null;
    }

    this.ending.clear();

    const error = new AdenaMobileError(AdenaMobileErrorCode.CANCELED, 'The page stopped waiting for Adena');

    this.connecting?.reject(error);
    this.connecting = null;
    this.waiting.forEach(({ reject }) => reject(error));
    this.waiting.clear();
  }

  /** The same object until something changes, so it works with `useSyncExternalStore`. */
  getState(): MobileState {
    return this.state;
  }

  subscribe(listener: (state: MobileState) => void): () => void {
    this.listeners.add(listener);
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  /** Hears answers to requests made before the page was reloaded. Register it before `start`. */
  onResumedAnswer(listener: ResumedAnswerListener): () => void {
    this.resumedListeners.add(listener);
    return (): void => {
      this.resumedListeners.delete(listener);
    };
  }

  /**
   * Asks the wallet to connect and resolves once the user approves. Show `state.pairing.uri` as a QR code; on the
   * wallet's own device Adena is opened instead.
   */
  async connect({ chainId }: ConnectOptions = {}): Promise<MobileAccount> {
    const dapp = this.dapp();

    this.start();
    this.cancelConnect();

    const now = Date.now();
    const pairingKey = randomKey();
    const { privateKey, publicKey } = createRelayKeyPair();
    const expiresAt = now + PAIRING_MAX_AGE_MS;
    const pairing: StoredPairing = {
      id: bytesToHex(randomKey()).slice(0, 32),
      relayUrl: this.relayUrl,
      topic: relayTopicOf(pairingKey),
      pairingKey: bytesToHex(pairingKey),
      privateKey: bytesToHex(privateKey),
      uri: buildPairingUri({ pairingKey, publicKey, expiresAt }),
      ...(chainId ? { chainId } : {}),
      sameDevice: (this.options.isSameDevice ?? isMobileBrowser)(),
      expiresAt,
      ready: false,
    };
    const proposal: PairProposal = {
      type: RelayMessageType.PAIR_PROPOSAL,
      id: pairing.id,
      publicKey: bytesToBase64Url(publicKey),
      dapp,
      ...(chainId ? { chainId } : {}),
      expiresAt,
    };
    const answer = defer<MobileAccount>();

    // Subscribed before the proposal goes out, so the wallet's answer cannot be missed.
    this.connecting = answer;
    this.pairing = pairing;
    this.update();

    try {
      await this.publish(pairing.topic, sealRelayMessage(pairingKey, proposal), ttlUntil(expiresAt, now));
    }
    catch (error) {
      this.endPairing(pairing.id, this.relayError(error));
      return answer.promise;
    }

    if (this.pairing?.id === pairing.id && !this.pairing.session) {
      this.pairing = { ...this.pairing, ready: true };
      this.update();

      if (pairing.sameDevice) {
        callPage(() => this.open(pairing.uri));
      }
    }

    return answer.promise;
  }

  /** Stops waiting for `connect`, whose promise rejects with `CANCELED`. */
  cancelConnect(): void {
    const { pairing } = this;

    if (pairing) {
      if (pairing.session) {
        this.endInWallet(pairing.session);
      }
      else if (pairing.ready) {
        this.canceled = [...this.canceled, pairing];
      }

      this.endPairing(pairing.id, new AdenaMobileError(AdenaMobileErrorCode.CANCELED, 'The connection was canceled'));
    }
  }

  /**
   * Ends the session on both sides. The page is disconnected at once; it rejects with `DISCONNECT_PENDING` while the
   * wallet could not be told, which is tried again by itself and by another call.
   */
  async disconnect(): Promise<void> {
    this.start();
    this.cancelConnect();

    const session = this.session;

    if (session) {
      this.endInWallet(session);
      this.endSession('The page disconnected from Adena');
    }

    if (!await this.sendEndings()) {
      throw new AdenaMobileError(AdenaMobileErrorCode.DISCONNECT_PENDING, 'Disconnected here, but Adena could not be told yet');
    }
  }

  signTransaction(params: TransactionParams, options?: RequestOptions): Promise<SignTransactionResult> {
    return this.request(RequestMethod.SIGN_TRANSACTION, params, options);
  }

  /**
   * On `TRANSACTION_PENDING` (its `data.hash` names the transaction) and `REQUEST_EXPIRED` the transaction may be on
   * chain: look it up instead of sending it again.
   */
  signAndBroadcast(params: TransactionParams, options?: RequestOptions): Promise<SignAndBroadcastResult> {
    return this.request(RequestMethod.SIGN_AND_BROADCAST, params, options);
  }

  /**
   * Proves control of the account to a service. The proof's origin is `relayOriginOf(<this site>)`, not the site's https
   * origin, so the service has to accept that one.
   */
  signArbitrary({ signer, ...params }: Omit<SignArbitraryParams, 'signer'> & { signer?: string }, options?: RequestOptions): Promise<SignArbitraryResult> {
    this.start();
    return this.request(RequestMethod.SIGN_ARBITRARY, { ...params, signer: signer ?? this.session?.address ?? '' }, options);
  }

  /** Opens the wallet for what is waiting, from a tap when the browser blocked the link the SDK opened. */
  openWallet(): void {
    if (this.state.walletLink) {
      this.open(this.state.walletLink);
    }
  }

  private async request<T>(method: RequestMethod, params: TransactionParams | SignArbitraryParams, { chainId, expiresInMs = DEFAULT_REQUEST_AGE_MS }: RequestOptions = {}): Promise<T> {
    this.start();

    const session = this.session;
    const now = Date.now();

    if (!session || session.expiresAt <= now) {
      throw new AdenaMobileError(AdenaMobileErrorCode.NOT_CONNECTED, 'Connect to Adena first');
    }

    const message: RelayRequest = {
      type: RelayMessageType.REQUEST,
      id: bytesToHex(randomKey()).slice(0, 32),
      method,
      chainId: chainId ?? session.chainId,
      expiresAt: now + Math.min(expiresInMs, LONGEST_REQUEST_AGE_MS),
      params,
    };
    const sealed = sealRelayMessage(hexToBytes(session.key), message);

    if (JSON.stringify(message).length > REQUEST_MAX_CHARS || sealed.length > RELAY_MAX_MESSAGE_CHARS) {
      throw new AdenaMobileError(AdenaMobileErrorCode.INVALID_ARGUMENT, 'The request is too large');
    }

    const answer = defer<WalletResponse>();
    const { id, expiresAt } = message;

    this.waiting.set(id, answer);
    const request: StoredRequest = { id, topic: session.topic, method, expiresAt, sent: false, sealed };

    this.requests = [...this.requests, request];
    this.update();

    // Not awaited: the wallet's answer may come although the relay's did not.
    this.sendRequest(request).catch(() => undefined);

    const response = await answer.promise;

    if (response.status === 'failure') {
      throw errorOf(response);
    }

    return (response.data ?? {}) as T;
  }

  // Fails the request only when the relay surely does not hold it. Otherwise the wallet may still answer, so it waits
  // until its deadline and is sent again; the wallet asks once per request id. A resumed one may have been sent before.
  private async sendRequest({ id, topic, sealed, expiresAt }: StoredRequest, resumed = false): Promise<void> {
    if (!sealed) {
      return;
    }

    const { relay } = this;
    const sameDevice = this.session?.sameDevice === true;
    const isWaiting = (): boolean => this.relay === relay && this.requests.some(request => request.id === id);
    let maybeStored = resumed;

    for (let delay = MIN_RETRY_MS; isWaiting() && Date.now() < expiresAt; delay = Math.min(delay * 2, MAX_RETRY_MS)) {
      try {
        await this.publish(topic, sealed, ttlUntil(expiresAt, Date.now()), !sameDevice);
        break;
      }
      catch (error) {
        maybeStored ||= error instanceof RelayError && error.maybeStored;

        if (!maybeStored) {
          if (isWaiting()) {
            this.endRequest(id, this.relayError(error));
          }

          return;
        }
      }

      await new Promise(resolve => setTimeout(resolve, delay));
    }

    if (!isWaiting() || Date.now() >= expiresAt) {
      return;
    }

    this.requests = this.requests.map(request => (request.id === id ? { ...request, sent: true, sealed: undefined } : request));
    this.update();

    // After a reload the user may be done in the wallet already, so only `walletLink` is offered.
    if (sameDevice && !resumed) {
      callPage(() => this.open(OPEN_WALLET_URI));
    }
  }

  private receive({ topic, messageId, message }: RelayInboundMessage): void {
    if (this.seen.includes(messageId)) {
      this.relay?.ack(topic, messageId);
      return;
    }

    const { pairing, session } = this;
    let handled = false;

    if (pairing && topic === pairing.topic && !pairing.session) {
      handled = this.receivePairing(pairing, this.read(pairing.pairingKey, message));
    }
    else if (pairing?.session && topic === pairing.session.topic) {
      handled = this.receiveAccount(pairing, pairing.session, this.read(pairing.session.key, message));
    }
    else if (session && topic === session.topic) {
      handled = this.receiveSession(this.read(session.key, message));
    }
    else {
      const canceled = this.canceled.find(item => item.topic === topic);

      handled = canceled !== undefined && this.receiveCanceled(canceled, this.read(canceled.pairingKey, message));
    }

    // An ack deletes the message for every tab, so one that is not for this tab is left alone.
    if (handled) {
      this.seen.push(messageId);
      this.seen.splice(0, this.seen.length - MAX_SEEN);
      this.relay?.ack(topic, messageId);
    }
  }

  private read(key: string, message: string): WalletMessage | null {
    try {
      return parseWalletMessage(openRelayMessage(hexToBytes(key), message));
    }
    catch {
      return null;
    }
  }

  private receivePairing(pairing: StoredPairing, message: WalletMessage | null): boolean {
    if (message?.type !== RelayMessageType.PAIR_RESPONSE || message.id !== pairing.id) {
      return false;
    }

    if (message.response.status === 'failure') {
      this.endPairing(pairing.id, errorOf(message.response));
      return true;
    }

    const session = this.sessionKeyOf(pairing, message);

    if (session) {
      this.pairing = { ...pairing, session };
      this.update();
    }
    else {
      this.endPairing(pairing.id, new AdenaMobileError(AdenaMobileErrorCode.RELAY_ERROR, 'Adena sent a key that cannot be used'));
    }

    return true;
  }

  private receiveCanceled(pairing: StoredPairing, message: WalletMessage | null): boolean {
    if (message?.type !== RelayMessageType.PAIR_RESPONSE || message.id !== pairing.id) {
      return false;
    }

    const session = message.response.status === 'success' ? this.sessionKeyOf(pairing, message) : null;

    if (session) {
      this.endInWallet(session);
    }

    this.canceled = this.canceled.filter(({ id }) => id !== pairing.id);
    this.update();
    return true;
  }

  private sessionKeyOf(pairing: StoredPairing, { publicKey, expiresAt }: Extract<WalletMessage, { type: 'pair_response' }>): SessionKey | null {
    try {
      const key = deriveSessionKey(hexToBytes(pairing.privateKey), base64UrlToBytes(publicKey ?? ''), hexToBytes(pairing.pairingKey));
      const latest = Date.now() + RELAY_SESSION_TTL_MS;

      return { topic: relayTopicOf(key), key: bytesToHex(key), expiresAt: Math.min(expiresAt ?? latest, latest) };
    }
    catch {
      return null;
    }
  }

  private receiveAccount(pairing: StoredPairing, key: SessionKey, message: WalletMessage | null): boolean {
    if (!message) {
      return false;
    }

    if (message.type === RelayMessageType.SESSION_DELETE) {
      this.endPairing(pairing.id, new AdenaMobileError(AdenaMobileErrorCode.NOT_CONNECTED, 'Adena could not complete the connection'));
      return true;
    }

    if (message.id !== pairing.id) {
      return false;
    }

    const { status, data } = message.response;

    if (status === 'failure') {
      this.endPairing(pairing.id, errorOf(message.response));
      return true;
    }

    if (typeof data?.address !== 'string' || typeof data.chainId !== 'string') {
      this.endInWallet(key);
      this.endPairing(pairing.id, new AdenaMobileError(AdenaMobileErrorCode.RELAY_ERROR, 'Adena sent no account'));
      return true;
    }

    const previous = this.session;
    const session: StoredSession = {
      ...key,
      relayUrl: this.relayUrl,
      sameDevice: pairing.sameDevice,
      address: data.address,
      ...(typeof data.publicKey === 'string' ? { publicKey: data.publicKey } : {}),
      chainId: data.chainId,
    };
    const { connecting } = this;

    this.pairing = null;
    this.connecting = null;
    this.session = session;
    writeJson(this.shared, StorageKey.SESSION, session);

    // Replaced in one step: listeners never see the page disconnected in between.
    // A copy of this tab may have stored the very same session first.
    if (previous && previous.topic !== session.topic) {
      this.dropRequests('Another connection replaced this one');
      this.endInWallet(previous);
    }

    this.update();
    connecting?.resolve(accountOf(session));
    return true;
  }

  private receiveSession(message: WalletMessage | null): boolean {
    if (message?.type === RelayMessageType.SESSION_DELETE) {
      this.endSession('Adena ended the connection');
      return true;
    }

    const request = message && this.requests.find(({ id }) => id === message.id);

    if (!request || message.type !== RelayMessageType.RESPONSE) {
      return false;
    }

    const waiter = this.waiting.get(request.id);

    this.waiting.delete(request.id);
    this.requests = this.requests.filter(({ id }) => id !== request.id);
    this.update();

    if (waiter) {
      waiter.resolve(message.response);
    }
    else {
      const { id, method, expiresAt, sent } = request;

      this.resumedListeners.forEach(listener => callPage(() => listener({ request: { id, method, expiresAt, sent }, response: message.response })));
    }

    return true;
  }

  private endPairing(id: string, error: AdenaMobileError): void {
    if (this.pairing?.id !== id) {
      return;
    }

    const { connecting } = this;

    this.pairing = null;
    this.connecting = null;
    this.update();
    connecting?.reject(error);
  }

  private endRequest(id: string, error: AdenaMobileError): void {
    const waiter = this.waiting.get(id);

    this.waiting.delete(id);
    this.requests = this.requests.filter(request => request.id !== id);
    this.update();
    waiter?.reject(error);
  }

  private endSession(reason: string): void {
    const topic = this.session?.topic;

    this.session = null;

    // Another tab may have connected again meanwhile.
    if (this.readSession()?.topic === topic) {
      writeJson(this.shared, StorageKey.SESSION, null);
    }

    this.dropRequests(reason);
    this.update();
  }

  // Requests of a session that is gone get no answer.
  private dropRequests(reason: string): void {
    this.requests
      .filter(request => request.topic !== this.session?.topic)
      .forEach(request => this.endRequest(request.id, new AdenaMobileError(AdenaMobileErrorCode.NOT_CONNECTED, reason)));
  }

  // Stored first, so neither a failure nor a reload leaves the wallet connected.
  private endInWallet({ topic, key, expiresAt }: SessionKey): void {
    this.saveEndings([...this.readEndings().filter(item => item.topic !== topic), { topic, key, expiresAt, relayUrl: this.relayUrl }]);
    this.sendEndings().catch(() => undefined);
  }

  // Shared by the tabs, like the session: the one that ended it may be closed.
  private readEndings(): StoredEnding[] {
    return (readJson<StoredEnding[]>(this.shared, StorageKey.ENDING) ?? []).filter(({ expiresAt }) => expiresAt > Date.now());
  }

  private saveEndings(endings: StoredEnding[]): void {
    writeJson(this.shared, StorageKey.ENDING, endings.length > 0 ? endings : null);
  }

  // Whether the relay took every session_delete.
  private async sendEndings(): Promise<boolean> {
    const endings = this.readEndings().filter(({ relayUrl }) => relayUrl === this.relayUrl);
    const sent = await Promise.all(endings.map((ending) => {
      const sending = this.ending.get(ending.topic) ?? this.sendSessionDelete(ending);

      this.ending.set(ending.topic, sending);
      return sending;
    }));

    return !sent.includes(false);
  }

  private async sendSessionDelete({ key, topic, expiresAt }: SessionKey): Promise<boolean> {
    const message = { type: RelayMessageType.SESSION_DELETE, id: bytesToHex(randomKey()).slice(0, 32) };
    const { relay } = this;

    try {
      await this.publish(topic, sealRelayMessage(hexToBytes(key), message), sessionDeleteTtl(expiresAt, Date.now()));
      this.saveEndings(this.readEndings().filter(item => item.topic !== topic));
      this.endingDelay = MIN_RETRY_MS;
      return true;
    }
    catch {
      return false;
    }
    finally {
      // Stopped meanwhile: the next start sends what is left.
      if (this.relay && this.relay === relay) {
        this.ending.delete(topic);
        this.scheduleEndings();
      }
    }
  }

  private scheduleEndings(): void {
    if (this.endingTimer || !this.readEndings().some(({ relayUrl, topic }) => relayUrl === this.relayUrl && !this.ending.has(topic))) {
      return;
    }

    this.endingTimer = setTimeout(() => {
      this.endingTimer = null;
      this.sendEndings().catch(() => undefined);
    }, this.endingDelay);
    this.endingDelay = Math.min(this.endingDelay * 2, MAX_RETRY_MS);
  }

  private publish(topic: string, message: string, ttl: number, prompt = false): Promise<void> {
    return this.relay
      ? this.relay.publish(topic, message, ttl, prompt)
      : Promise.reject(new Error('The page stopped waiting for Adena'));
  }

  private relayError(error: unknown): AdenaMobileError {
    return new AdenaMobileError(AdenaMobileErrorCode.RELAY_ERROR, error instanceof Error ? error.message : 'Could not reach the Adena relay');
  }

  private open(url: string): void {
    (this.options.openLink ?? openLink)(url);
  }

  private dapp(): PairProposal['dapp'] {
    const { name, icon, url = typeof window === 'undefined' ? '' : window.location.origin } = this.options.dapp;

    if (!/^https:\/\//i.test(url)) {
      throw new AdenaMobileError(AdenaMobileErrorCode.INVALID_ARGUMENT, 'Adena connects https sites only. Set dapp.url when the page runs on http, e.g. in development.');
    }

    return { name, url, ...(icon ? { icon } : {}) };
  }

  private clientId(): string {
    const saved = this.shared.getItem(StorageKey.CLIENT);

    if (saved && /^[0-9a-f]{64}$/.test(saved)) {
      return saved;
    }

    const created = bytesToHex(randomKey());

    this.shared.setItem(StorageKey.CLIENT, created);
    return created;
  }

  private readSession(): StoredSession | null {
    const session = readJson<StoredSession>(this.shared, StorageKey.SESSION);

    return session?.relayUrl === this.relayUrl && session.expiresAt > Date.now() ? session : null;
  }

  // The relay keeps an answer for the clock skew after the deadline; a page that could not listen gets time to fetch it.
  private deadlineOf({ expiresAt }: { expiresAt: number }, grace: number): number {
    return Math.max(expiresAt + grace, Math.min(this.catchUpUntil, expiresAt + RELAY_CLOCK_SKEW_MS));
  }

  // The page could not listen for a while: answers may wait on the relay.
  private resume(): void {
    this.catchUp(Date.now());
    this.update();
    this.sendEndings().catch(() => undefined);
  }

  private catchUp(now: number): void {
    this.catchUpUntil = now + CATCH_UP_MS;
    this.wakeAt = null;
    this.relay?.reconnect();
  }

  private saveRequests(): void {
    const { requests } = this;

    try {
      writeJson(this.tab, StorageKey.REQUESTS, requests.length > 0 ? requests : null);
    }
    catch {
      // Out of space: without the messages an answer still finds its request after a reload.
      writeJson(this.tab, StorageKey.REQUESTS, requests.map(request => ({ ...request, sealed: undefined })));
    }
  }

  // Ends what is past its deadline and returns the next one.
  private expire(now: number): number | null {
    if (this.session && this.session.expiresAt <= now) {
      this.endSession('The connection to Adena expired');
    }

    if (this.pairing && this.deadlineOf(this.pairing, PAIRING_GRACE_MS) <= now) {
      this.endPairing(this.pairing.id, new AdenaMobileError(AdenaMobileErrorCode.REQUEST_EXPIRED, 'Adena did not answer in time'));
    }

    this.canceled = this.canceled.filter(pairing => this.deadlineOf(pairing, PAIRING_GRACE_MS) > now);
    this.requests
      .filter(request => this.deadlineOf(request, REQUEST_GRACE_MS) <= now)
      .forEach(request => this.endRequest(request.id, new AdenaMobileError(AdenaMobileErrorCode.REQUEST_EXPIRED, 'Adena did not answer in time')));

    const deadlines = [
      ...(this.session ? [this.session.expiresAt] : []),
      ...(this.pairing ? [this.deadlineOf(this.pairing, PAIRING_GRACE_MS)] : []),
      ...this.canceled.map(pairing => this.deadlineOf(pairing, PAIRING_GRACE_MS)),
      ...this.requests.map(request => this.deadlineOf(request, REQUEST_GRACE_MS)),
    ];

    return deadlines.length > 0 ? Math.min(...deadlines) : null;
  }

  // Stores, subscribes and publishes the current state; called after every change.
  private update(): void {
    if (!this.relay) {
      return;
    }

    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    const now = Date.now();

    // A timer this late means the page was suspended, whichever event is the first to say so.
    if (this.wakeAt !== null && this.wakeAt !== this.catchUpUntil && now - this.wakeAt >= SUSPEND_MS) {
      this.catchUp(now);
    }

    const next = this.expire(now);
    const { pairing, session, requests } = this;

    if (next !== null) {
      if (this.timer) {
        clearTimeout(this.timer);
      }

      this.timer = setTimeout(() => this.update(), Math.max(0, next - now) + 1);
    }

    this.wakeAt = next;

    writeJson(this.tab, StorageKey.PAIRING, pairing);
    writeJson(this.tab, StorageKey.CANCELED, this.canceled.length > 0 ? this.canceled : null);
    this.saveRequests();

    const topics = [pairing?.session?.topic ?? pairing?.topic, session?.topic, ...this.canceled.map(({ topic }) => topic)].filter((topic): topic is string => topic !== undefined);

    this.relay.setTopics(topics);

    const shownPairing = pairing?.ready && !pairing.session ? pairing : null;
    const walletLink = shownPairing?.sameDevice
      ? shownPairing.uri
      : session?.sameDevice && requests.some(({ sent }) => sent) ? OPEN_WALLET_URI : null;

    this.state = {
      status: session ? 'connected' : pairing ? 'connecting' : 'disconnected',
      account: session ? accountOf(session) : null,
      pairing: shownPairing ? { uri: shownPairing.uri, expiresAt: shownPairing.expiresAt, sameDevice: shownPairing.sameDevice } : null,
      requests: requests.map(({ id, method, expiresAt, sent }) => ({ id, method, expiresAt, sent })),
      walletLink,
    };
    [...this.listeners].forEach(listener => callPage(() => listener(this.state)));
  }

  private listen(): () => void {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return () => undefined;
    }

    let hiddenAt: number | null = null;
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        return;
      }

      // A phone browser is suspended while Adena is in front, and its socket dies without a close event.
      if (hiddenAt !== null && Date.now() - hiddenAt >= SUSPEND_MS) {
        this.resume();
      }

      hiddenAt = null;
    };
    const onPageShow = (event: PageTransitionEvent): void => {
      if (event.persisted) {
        // Storage events do not reach a page kept in the back-forward cache.
        this.resume();
        followSession();
      }
    };
    const onOnline = (): void => this.resume();
    const followSession = (): void => {
      this.session = this.readSession();
      this.dropRequests('The connection to Adena ended');
      this.update();
    };
    // Another tab connected or disconnected.
    const onStorage = (event: StorageEvent): void => {
      if (event.key === StorageKey.SESSION || event.key === null) {
        followSession();
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('online', onOnline);
    window.addEventListener('storage', onStorage);

    return (): void => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('storage', onStorage);
    };
  }
}
