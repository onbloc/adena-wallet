export interface RelayInboundMessage {
  topic: string;
  messageId: string;
  /** Base64 envelope; only the two peers hold the key. */
  message: string;
}

export interface RelaySocket {
  readonly readyState: number;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  send(data: string): void;
  close(): void;
}

export type RelaySocketFactory = (url: string) => RelaySocket;

export const RelayClientErrorCode = {
  /** No open socket, or it closed before the answer. */
  DISCONNECTED: 'disconnected',
  /** One call got no answer. */
  TIMEOUT: 'timeout',
} as const;

export class RelayError extends Error {
  /** @param maybeStored The relay may hold the message although it did not confirm it. */
  constructor(readonly code: string, message: string, readonly maybeStored = false) {
    super(message);
    this.name = 'RelayError';
  }
}

interface Pending {
  resolve: (result: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface Waiter {
  resolve: () => void;
  reject: (error: Error) => void;
}

const OPEN = 1;
const RPC_TIMEOUT_MS = 10_000;
const PUBLISH_ATTEMPTS = 3;
const MIN_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;

// Answers that tell the relay did not store the message; a database timeout or an unknown error may follow a commit.
const REFUSALS = ['invalid_argument', 'topic_full', 'rate_limited', 'storage_full'];

const isTransient = (error: unknown): boolean =>
  error instanceof RelayError && (error.code === RelayClientErrorCode.DISCONNECTED || error.code === RelayClientErrorCode.TIMEOUT);

// JSON-RPC over `GET /v1/relay?clientId=` (adena-push-service docs/relay.md). Connected only while there is a topic
// to listen to or a call to finish.
export class RelayClient {
  private socket: RelaySocket | null = null;
  private topics = new Set<string>();
  private readonly pending = new Map<number, Pending>();
  private readonly waiters = new Set<Waiter>();
  private nextId = 1;
  private calls = 0;
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;

  constructor(
    private readonly url: string,
    private readonly clientId: string,
    private readonly onMessage: (message: RelayInboundMessage) => void,
    private readonly createSocket: RelaySocketFactory = (address): RelaySocket => new WebSocket(address) as unknown as RelaySocket,
  ) {}

  // Kept across reconnects; the relay sends every unacked message again on each subscribe.
  setTopics(topics: readonly string[]): void {
    const next = new Set(topics);

    if (this.isOpen()) {
      [...this.topics].filter(topic => !next.has(topic)).forEach(topic => this.request('unsubscribe', { topic }).catch(() => undefined));
      [...next].filter(topic => !this.topics.has(topic)).forEach(topic => this.request('subscribe', { topic }).catch(() => undefined));
    }

    this.topics = next;

    if (next.size > 0) {
      this.connect();
    }
    else {
      this.disconnectIfIdle();
    }
  }

  // Sent again after a lost connection or answer: the wallet handles a repeated message id once.
  async publish(topic: string, message: string, ttl: number, prompt = false): Promise<void> {
    let maybeStored = false;

    for (let attempt = 1; ; attempt += 1) {
      try {
        await this.call('publish', { topic, message, ttl, prompt });
        return;
      }
      catch (error) {
        const { code, message: reason, maybeStored: unconfirmed } = error as RelayError;

        // A later refusal does not undo an earlier attempt.
        maybeStored ||= unconfirmed;

        if (attempt >= PUBLISH_ATTEMPTS || this.closed || !isTransient(error)) {
          throw new RelayError(code, reason, maybeStored);
        }
      }
    }
  }

  // Deletes the message from the relay. A lost ack only means the message comes again.
  ack(topic: string, messageId: string): void {
    this.call('ack', { topic, messageId }).catch(() => undefined);
  }

  // A page that was suspended can hold a dead socket that still reads as open.
  reconnect(): void {
    if (this.closed || (this.topics.size === 0 && this.calls === 0)) {
      return;
    }

    this.dropSocket();
    this.connect();
  }

  close(): void {
    this.closed = true;
    this.dropSocket();
    this.rejectWaiters(new RelayError(RelayClientErrorCode.DISCONNECTED, 'The relay client was closed'));
  }

  private async call(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    this.calls += 1;

    try {
      await this.whenOpen();
      return await this.request(method, params);
    }
    finally {
      this.calls -= 1;
      this.disconnectIfIdle();
    }
  }

  private request(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const socket = this.socket;

    if (!socket || socket.readyState !== OPEN) {
      return Promise.reject(new RelayError(RelayClientErrorCode.DISCONNECTED, 'The relay is not connected'));
    }

    const id = this.nextId++;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new RelayError(RelayClientErrorCode.TIMEOUT, `The relay did not answer ${method}`, true));

        // The socket is probably dead although it reads as open; the next attempt needs a new one.
        if (this.socket === socket) {
          this.reconnect();
        }
      }, RPC_TIMEOUT_MS);

      this.pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }

  private isOpen(): boolean {
    return this.socket?.readyState === OPEN;
  }

  private whenOpen(): Promise<void> {
    if (this.isOpen()) {
      return Promise.resolve();
    }

    if (this.closed) {
      return Promise.reject(new RelayError(RelayClientErrorCode.DISCONNECTED, 'The relay client was closed'));
    }

    return new Promise((resolve, reject) => {
      const settle = (finish: () => void): void => {
        clearTimeout(timer);
        this.waiters.delete(waiter);
        finish();
      };
      const waiter: Waiter = {
        resolve: () => settle(resolve),
        reject: error => settle(() => reject(error)),
      };
      const timer = setTimeout(
        () => waiter.reject(new RelayError(RelayClientErrorCode.DISCONNECTED, `Could not reach the relay at ${this.url}`)),
        RPC_TIMEOUT_MS,
      );

      this.waiters.add(waiter);
      this.connect();
    });
  }

  private connect(): void {
    if (this.closed || this.socket || this.retryTimer) {
      return;
    }

    const socket = this.createSocket(`${this.url.replace(/\/+$/, '')}/v1/relay?clientId=${this.clientId}`);

    this.socket = socket;
    socket.onopen = (): void => {
      if (this.socket !== socket) {
        return;
      }

      this.attempt = 0;
      this.topics.forEach(topic => this.request('subscribe', { topic }).catch(() => undefined));
      [...this.waiters].forEach(waiter => waiter.resolve());
    };
    socket.onmessage = (event): void => {
      if (this.socket === socket) {
        this.receive(event.data);
      }
    };
    socket.onerror = (): void => undefined;
    socket.onclose = (): void => {
      if (this.socket !== socket) {
        return;
      }

      this.socket = null;
      this.rejectPending();

      if (this.topics.size > 0 || this.waiters.size > 0) {
        this.scheduleRetry();
      }
    };
  }

  private scheduleRetry(): void {
    const delay = Math.min(MAX_RETRY_MS, MIN_RETRY_MS * 2 ** this.attempt);

    this.attempt += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;

      if (this.topics.size > 0 || this.waiters.size > 0) {
        this.connect();
      }
    }, delay);
  }

  private disconnectIfIdle(): void {
    if (this.topics.size === 0 && this.calls === 0) {
      this.dropSocket();
    }
  }

  private dropSocket(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }

    const socket = this.socket;

    this.socket = null;
    this.rejectPending();
    socket?.close();
  }

  private rejectPending(): void {
    const pending = [...this.pending.values()];

    this.pending.clear();
    pending.forEach(({ reject, timer }) => {
      clearTimeout(timer);
      reject(new RelayError(RelayClientErrorCode.DISCONNECTED, 'The relay connection was closed', true));
    });
  }

  private rejectWaiters(error: Error): void {
    [...this.waiters].forEach(waiter => waiter.reject(error));
  }

  private receive(data: unknown): void {
    let frame: { id?: unknown; result?: Record<string, unknown>; error?: { code?: unknown; message?: unknown }; method?: unknown; params?: Partial<RelayInboundMessage> };

    try {
      frame = JSON.parse(String(data));
    }
    catch {
      return;
    }

    if (typeof frame?.id === 'number') {
      const pending = this.pending.get(frame.id);

      if (!pending) {
        return;
      }

      this.pending.delete(frame.id);
      clearTimeout(pending.timer);

      if (frame.error) {
        const code = String(frame.error.code ?? 'internal');

        pending.reject(new RelayError(code, String(frame.error.message ?? 'Relay error'), !REFUSALS.includes(code)));
      }
      else {
        pending.resolve(frame.result ?? {});
      }

      return;
    }

    const params = frame?.params;

    if (frame?.method === 'message' && typeof params?.topic === 'string' && typeof params.messageId === 'string' && typeof params.message === 'string') {
      this.onMessage({ topic: params.topic, messageId: params.messageId, message: params.message });
    }
  }
}
