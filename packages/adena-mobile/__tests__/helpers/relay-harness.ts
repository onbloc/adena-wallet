import { buildCallbackUrl } from '../../src/deeplink/dapp-protocol';
import { DappRequest, DappResponseStatus } from '../../src/domain/dapp';
import { RelayClient, RelayInboundMessage, RelayPublishOptions } from '../../src/infrastructure/relay/relay-client';
import { createRelayKeyPair, deriveSessionKey, openRelayMessage, relayTopicOf, sealRelayMessage } from '../../src/relay/relay-crypto';
import { StorageConnectedAppRepository } from '../../src/repositories/connected-app.repository';
import { MemoryRelaySessionRepository, RelaySessionRepository } from '../../src/repositories/relay-session.repository';
import { AccountService } from '../../src/services/account.service';
import { ConnectedAppService } from '../../src/services/connected-app.service';
import { RelayService } from '../../src/services/relay.service';
import { MemoryKeyValueStore } from '../../src/storage/memory-key-value-store';
import { randomBytes } from '../../src/utils/id';

// Shared by the RelayService suites: a scripted relay and the web app's side of the protocol.
export const NOW = 1_765_000_000_000;
export const ORIGIN = 'https://gnoswap.io';
export const DAPP = { name: 'GnoSwap', url: 'https://gnoswap.io/swap' };

export class FakeRelayClient implements RelayClient {
  topics: string[] = [];
  published: { topic: string; message: string; options: RelayPublishOptions }[] = [];
  acked: string[] = [];
  started = false;
  failPublish: boolean | Error = false;
  attempts = 0;
  // Errors for the next publishes, one each, ahead of failPublish.
  failures: Error[] = [];
  // Holds publishes until it settles, to act while an answer is on its way.
  publishGate: Promise<void> | null = null;
  private listener: ((message: RelayInboundMessage) => void) | null = null;

  history: string[][] = [];

  setTopics(topics: readonly string[]): void {
    this.topics = [...topics];
    this.history.push([...topics]);
  }

  start(): void {
    this.started = true;
  }

  stop(): void {
    this.started = false;
  }

  async publish(topic: string, message: string, options: RelayPublishOptions): Promise<string> {
    this.attempts += 1;

    if (this.publishGate) {
      await this.publishGate;
    }

    const failure = this.failures.shift();

    if (failure) {
      throw failure;
    }

    if (this.failPublish) {
      throw this.failPublish instanceof Error ? this.failPublish : new Error('offline');
    }

    this.published.push({ topic, message, options });
    return `m${this.published.length}`;
  }

  ack(_topic: string, messageId: string): void {
    this.acked.push(messageId);
  }

  onMessage(listener: (message: RelayInboundMessage) => void): () => void {
    this.listener = listener;
    return () => undefined;
  }

  deliver(topic: string, messageId: string, message: string): void {
    this.listener?.({ topic, messageId, message });
  }

  lastOn(topic: string, key: Uint8Array): Record<string, unknown> {
    const last = this.published.filter(item => item.topic === topic).at(-1);

    return openRelayMessage(key, last!.message) as Record<string, unknown>;
  }

  // TTLs of the messages of one type published on a topic.
  ttlsOn(topic: string, key: Uint8Array, type: string): number[] {
    return this.published
      .filter(item => item.topic === topic && (openRelayMessage(key, item.message) as { type?: unknown }).type === type)
      .map(item => item.options.ttl);
  }
}

// The web app's side of the protocol, with a QR code made at `now`.
export const createDapp = (now = NOW) => {
  const pairingKey = randomBytes(32);
  const keys = createRelayKeyPair();

  return {
    pairingKey,
    keys,
    pairingTopic: relayTopicOf(pairingKey),
    url: `adena://pair?v=1&key=${Buffer.from(pairingKey).toString('base64url')}&pub=${Buffer.from(keys.publicKey).toString('base64url')}&expiresAt=${now + 60_000}`,
    proposal: (overrides: Record<string, unknown> = {}) => sealRelayMessage(pairingKey, {
      type: 'pair_proposal',
      id: 'p1',
      publicKey: Buffer.from(keys.publicKey).toString('base64url'),
      dapp: DAPP,
      chainId: 'test',
      expiresAt: now + 60_000,
      ...overrides,
    }),
  };
};

export const createRelayHarness = (repository: RelaySessionRepository = new MemoryRelaySessionRepository()) => {
  const client = new FakeRelayClient();
  // Tests move clock.now forward to let time pass.
  const clock = { now: NOW };
  const connectedApps = new ConnectedAppService(new StorageConnectedAppRepository(new MemoryKeyValueStore()));
  const service = new RelayService(repository, client, connectedApps, { getCurrentAccount: () => ({ id: 'acc1' }) } as unknown as AccountService, () => clock.now);
  const received: DappRequest[] = [];

  service.setRequestHandler((request) => {
    received.push(request);
    return 'queued';
  });

  // Scans, receives the proposal and approves it like DappService.approveConnect does.
  const connect = async (dapp = createDapp(clock.now)) => {
    const pending = service.pair(dapp.url);

    // Relay message ids are unique per message.
    client.deliver(dapp.pairingTopic, `proposal-${dapp.pairingTopic}`, dapp.proposal());
    const request = await pending;

    connectedApps.touch(request.callbackOrigin, request.dapp, 'acc1', 'net1');
    await service.handleCallback(buildCallbackUrl(request.callbackUrl!, { requestId: request.requestId, status: DappResponseStatus.SUCCESS, data: { address: 'g1me' } }));

    const response = client.lastOn(dapp.pairingTopic, dapp.pairingKey);
    const sessionKey = deriveSessionKey(dapp.keys.privateKey, Buffer.from(response.publicKey as string, 'base64url'), dapp.pairingKey);

    return { dapp, request, response, sessionKey, sessionTopic: relayTopicOf(sessionKey) };
  };

  return { client, clock, connectedApps, repository, service, received, connect };
};

export type RelayHarness = ReturnType<typeof createRelayHarness>;
