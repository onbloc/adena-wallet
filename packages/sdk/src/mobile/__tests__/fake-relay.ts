import {
  base64UrlToBytes,
  bytesToBase64Url,
  createRelayKeyPair,
  deriveSessionKey,
  openRelayMessage,
  relayTopicOf,
  sealRelayMessage,
} from '@adena-wallet/protocol/connect';

import type { RelaySocket } from '../relay-client';

export interface StoredMessage {
  messageId: string;
  topic: string;
  sender: string;
  message: string;
  ttl: number;
  prompt: boolean;
}

interface Peer {
  clientId: string;
  topics: Set<string>;
  socket: FakeSocket;
}

export class FakeSocket implements RelaySocket {
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  // Reads as open, but nothing gets through, like the socket of a suspended page.
  dead = false;

  constructor(private readonly relay: FakeRelay, readonly url: string) {}

  send(data: string): void {
    if (!this.dead) {
      this.relay.receive(this, data);
    }
  }

  close(): void {
    this.relay.disconnect(this);
    this.readyState = 3;
  }
}

/** The relay's mailbox rules (adena-push-service docs/relay.md), in memory. */
export class FakeRelay {
  readonly messages: StoredMessage[] = [];
  readonly published: StoredMessage[] = [];
  readonly sockets: FakeSocket[] = [];
  offline = false;
  failPublish: string | null = null;
  // Stores what is published, but the answer gets lost or is an error.
  loseAnswer: 'lost' | 'unavailable' | null = null;
  private readonly peers = new Map<FakeSocket, Peer>();
  private nextId = 1;

  readonly createSocket = (url: string): FakeSocket => {
    const socket = new FakeSocket(this, url);

    this.sockets.push(socket);
    queueMicrotask(() => {
      if (this.offline) {
        socket.readyState = 3;
        socket.onclose?.();
        return;
      }

      this.peers.set(socket, { clientId: new URL(url).searchParams.get('clientId') ?? '', topics: new Set(), socket });
      socket.readyState = 1;
      socket.onopen?.();
    });
    return socket;
  };

  drop(): void {
    [...this.peers.keys()].forEach((socket) => {
      this.peers.delete(socket);
      socket.readyState = 3;
      socket.onclose?.();
    });
  }

  disconnect(socket: FakeSocket): void {
    this.peers.delete(socket);
  }

  receive(socket: FakeSocket, data: string): void {
    const { id, method, params } = JSON.parse(data);
    const peer = this.peers.get(socket);

    if (!peer) {
      return;
    }

    const answer = (body: Record<string, unknown>): void => queueMicrotask(() => socket.onmessage?.({ data: JSON.stringify({ id, ...body }) }));

    switch (method) {
      case 'subscribe':
        peer.topics.add(params.topic);
        answer({ result: {} });
        this.messages.filter(item => item.topic === params.topic && item.sender !== peer.clientId).forEach(item => this.deliver(peer, item));
        return;
      case 'unsubscribe':
        peer.topics.delete(params.topic);
        answer({ result: {} });
        return;
      case 'ack': {
        const index = this.messages.findIndex(item => item.messageId === params.messageId && item.sender !== peer.clientId);

        if (index >= 0) {
          this.messages.splice(index, 1);
        }

        answer({ result: {} });
        return;
      }
      default: {
        if (this.failPublish) {
          answer({ error: { code: this.failPublish, message: this.failPublish } });
          return;
        }

        const messageId = this.publish(peer.clientId, params);

        if (this.loseAnswer === 'unavailable') {
          answer({ error: { code: 'unavailable', message: 'unavailable' } });
        }
        else if (!this.loseAnswer) {
          answer({ result: { messageId } });
        }
      }
    }
  }

  publish(sender: string, { topic, message, ttl, prompt = false }: Pick<StoredMessage, 'topic' | 'message' | 'ttl'> & { prompt?: boolean }): string {
    const stored = { messageId: `m${this.nextId++}`, topic, sender, message, ttl, prompt };

    this.messages.push(stored);
    this.published.push(stored);
    this.peers.forEach((peer) => {
      if (peer.clientId !== sender && peer.topics.has(topic)) {
        this.deliver(peer, stored);
      }
    });
    return stored.messageId;
  }

  private deliver({ socket }: Peer, { topic, messageId, message }: StoredMessage): void {
    queueMicrotask(() => {
      if (!socket.dead) {
        socket.onmessage?.({ data: JSON.stringify({ method: 'message', params: { topic, messageId, message } }) });
      }
    });
  }
}

const WALLET = 'w'.repeat(64);

/** Answers like Adena Mobile's relay service. */
export class FakeWallet {
  key!: Uint8Array;
  topic!: string;
  private pairingKey!: Uint8Array;

  constructor(private readonly relay: FakeRelay) {}

  scan(uri: string): Record<string, unknown> {
    this.pairingKey = base64UrlToBytes(new URL(uri).searchParams.get('key') as string);
    return this.read(this.pairingKey)[0];
  }

  approve(uri: string, data: Record<string, unknown> = { address: 'g1account', publicKey: 'cHVi', chainId: 'gnoland-1' }): void {
    const { id } = this.scan(uri) as { id: string };

    this.shareKey(uri);
    this.send({ type: 'response', id, response: { requestId: id, status: 'success', data } });
  }

  shareKey(uri: string): void {
    const { id, publicKey } = this.scan(uri) as { id: string; publicKey: string };
    const pair = createRelayKeyPair();

    this.key = deriveSessionKey(pair.privateKey, base64UrlToBytes(publicKey), this.pairingKey);
    this.topic = relayTopicOf(this.key);
    this.sendTo(this.pairingKey, {
      type: 'pair_response',
      id,
      response: { requestId: id, status: 'success' },
      publicKey: bytesToBase64Url(pair.publicKey),
      expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
    });
  }

  reject(uri: string): void {
    const { id } = this.scan(uri) as { id: string };

    this.sendTo(this.pairingKey, { type: 'pair_response', id, response: { requestId: id, status: 'failure', error: { code: 'USER_REJECTED', message: 'User rejected the request' } } });
  }

  requests(): Record<string, unknown>[] {
    return this.read(this.key);
  }

  answer(id: string, response: Record<string, unknown>): void {
    this.send({ type: 'response', id, response: { requestId: id, ...response } });
  }

  send(body: Record<string, unknown>): void {
    this.sendTo(this.key, body);
  }

  private sendTo(key: Uint8Array, body: Record<string, unknown>): void {
    this.relay.publish(WALLET, { topic: relayTopicOf(key), message: sealRelayMessage(key, body), ttl: 300 });
  }

  private read(key: Uint8Array): Record<string, unknown>[] {
    const topic = relayTopicOf(key);

    return this.relay.published.filter(item => item.topic === topic && item.sender !== WALLET).map(item => openRelayMessage(key, item.message) as Record<string, unknown>);
  }
}
