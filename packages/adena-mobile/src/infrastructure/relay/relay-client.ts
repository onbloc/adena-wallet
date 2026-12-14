// WebSocket client for the Adena relay (adena-push-service apps/relay).

export interface RelayInboundMessage {
  topic: string;
  messageId: string;
  // Base64 envelope; only the peers hold the key.
  message: string;
}

export interface RelayPublishOptions {
  ttl: number;
  // Asks the relay to push to the devices registered for the topic.
  prompt?: boolean;
}

export interface RelayClient {
  // Desired subscriptions; the client keeps them across reconnects.
  setTopics(topics: readonly string[]): void;
  // Connects while started and there is something to listen to or send.
  start(): void;
  stop(): void;
  publish(topic: string, message: string, options: RelayPublishOptions): Promise<string>;
  ack(topic: string, messageId: string): void;
  onMessage(listener: (message: RelayInboundMessage) => void): () => void;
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

const OPEN = 1;
const RPC_TIMEOUT_MS = 10_000;
// Larger frames are dropped unread; the relay caps a message at 96 KiB of base64.
const MAX_FRAME_CHARS = 128 * 1024;
const MIN_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;

interface Pending {
  resolve: (result: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

// Codes the client raises itself; the others come from the relay (docs/relay.md).
export const RelayClientErrorCode = {
  // The socket is not open: every publish fails the same way until it reconnects.
  DISCONNECTED: 'disconnected',
  // One call got no answer; the socket may still be open.
  TIMEOUT: 'timeout',
} as const;

export class RelayError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export class WebSocketRelayClient implements RelayClient {
  private socket: RelaySocket | null = null;
  private started = false;
  private topics = new Set<string>();
  private readonly pending = new Map<number, Pending>();
  private readonly openWaiters = new Set<() => void>();
  private readonly listeners = new Set<(message: RelayInboundMessage) => void>();
  private nextId = 1;
  // Publishes and acks not yet answered; the socket stays open for them even without topics or after stop().
  private inflight = 0;
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly endpoint: string,
    private readonly clientId: () => string,
    private readonly createSocket: RelaySocketFactory = (url): RelaySocket => new WebSocket(url) as unknown as RelaySocket,
  ) {}

  setTopics(topics: readonly string[]): void {
    const next = new Set(topics);
    const open = this.isOpen();

    if (open) {
      [...this.topics].filter(topic => !next.has(topic)).forEach(topic => this.call('unsubscribe', { topic }).catch(() => undefined));
      [...next].filter(topic => !this.topics.has(topic)).forEach(topic => this.call('subscribe', { topic }).catch(() => undefined));
    }

    this.topics = next;

    if (this.idle()) {
      this.disconnect();
    }
    else {
      this.connect();
    }
  }

  start(): void {
    this.started = true;
    this.connect();
  }

  stop(): void {
    this.started = false;

    if (this.inflight === 0) {
      this.disconnect();
    }
  }

  async publish(topic: string, message: string, { ttl, prompt = false }: RelayPublishOptions): Promise<string> {
    this.inflight += 1;

    try {
      await this.whenOpen();
      const result = await this.call('publish', { topic, message, ttl, prompt });

      return String(result.messageId ?? '');
    }
    finally {
      this.settle();
    }
  }

  // The relay deletes an acked message, so the socket stays open until the ack is answered.
  ack(topic: string, messageId: string): void {
    if (!this.isOpen()) {
      return;
    }

    this.inflight += 1;
    this.call('ack', { topic, messageId }).catch(() => undefined).finally(() => this.settle());
  }

  onMessage(listener: (message: RelayInboundMessage) => void): () => void {
    this.listeners.add(listener);
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  private settle(): void {
    this.inflight -= 1;

    if (!this.started ? this.inflight === 0 : this.idle()) {
      this.disconnect();
    }
  }

  private idle(): boolean {
    return this.topics.size === 0 && this.openWaiters.size === 0 && this.inflight === 0;
  }

  private isOpen(): boolean {
    return this.socket?.readyState === OPEN;
  }

  private whenOpen(): Promise<void> {
    if (this.isOpen()) {
      return Promise.resolve();
    }

    if (!this.started) {
      return Promise.reject(new RelayError(RelayClientErrorCode.DISCONNECTED, 'The relay is not connected'));
    }

    return new Promise((resolve, reject) => {
      const done = (): void => {
        clearTimeout(timer);
        this.openWaiters.delete(done);
        resolve();
      };
      const timer = setTimeout(() => {
        this.openWaiters.delete(done);
        reject(new RelayError(RelayClientErrorCode.DISCONNECTED, 'Could not reach the Adena relay. Check your connection and try again.'));
      }, RPC_TIMEOUT_MS);

      this.openWaiters.add(done);
      this.connect();
    });
  }

  private connect(): void {
    if (!this.started || this.socket || this.retryTimer || this.idle()) {
      return;
    }

    const socket = this.createSocket(`${this.endpoint.replace(/\/+$/, '')}/v1/relay?clientId=${this.clientId()}`);

    this.socket = socket;
    socket.onopen = (): void => {
      this.attempt = 0;
      this.topics.forEach(topic => this.call('subscribe', { topic }).catch(() => undefined));
      [...this.openWaiters].forEach(waiter => waiter());
    };

    socket.onmessage = (event): void => this.receive(event.data);
    socket.onerror = (): void => undefined;
    socket.onclose = (): void => {
      if (this.socket !== socket) {
        return;
      }

      this.socket = null;
      this.failPending();
      this.scheduleRetry();
    };
  }

  private disconnect(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }

    const socket = this.socket;

    this.socket = null;
    this.failPending();
    socket?.close();
  }

  private scheduleRetry(): void {
    if (!this.started || this.idle()) {
      return;
    }

    const delay = Math.min(MAX_RETRY_MS, MIN_RETRY_MS * 2 ** this.attempt);

    this.attempt += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, delay);
  }

  private failPending(): void {
    this.pending.forEach(({ reject, timer }) => {
      clearTimeout(timer);
      reject(new RelayError(RelayClientErrorCode.DISCONNECTED, 'The relay connection was closed'));
    });
    this.pending.clear();
  }

  private call(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const socket = this.socket;

    if (!socket || socket.readyState !== OPEN) {
      return Promise.reject(new RelayError(RelayClientErrorCode.DISCONNECTED, 'The relay is not connected'));
    }

    const id = this.nextId++;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new RelayError(RelayClientErrorCode.TIMEOUT, 'The relay did not answer'));
      }, RPC_TIMEOUT_MS);

      this.pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }

  private receive(data: unknown): void {
    let frame: { id?: unknown; method?: unknown; params?: unknown; result?: unknown; error?: { code?: unknown; message?: unknown } };
    const text = String(data);

    if (text.length > MAX_FRAME_CHARS) {
      return;
    }

    try {
      frame = JSON.parse(text);
    }
    catch {
      return;
    }

    if (typeof frame.id === 'number') {
      const pending = this.pending.get(frame.id);

      if (!pending) {
        return;
      }

      this.pending.delete(frame.id);
      clearTimeout(pending.timer);

      if (frame.error) {
        pending.reject(new RelayError(String(frame.error.code ?? 'internal'), String(frame.error.message ?? 'Relay error')));
      }
      else {
        pending.resolve((frame.result ?? {}) as Record<string, unknown>);
      }

      return;
    }

    const params = frame.params as Partial<RelayInboundMessage> | undefined;

    if (frame.method === 'message' && params && typeof params.topic === 'string' && typeof params.messageId === 'string' && typeof params.message === 'string') {
      const message = { topic: params.topic, messageId: params.messageId, message: params.message };

      this.listeners.forEach(listener => listener(message));
    }
  }
}
