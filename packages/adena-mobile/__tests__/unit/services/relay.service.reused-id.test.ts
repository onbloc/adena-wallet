import { buildCallbackUrl } from '../../../src/deeplink/dapp-protocol';
import { DappRequest, DappResponseStatus } from '../../../src/domain/dapp';
import { openRelayMessage, sealRelayMessage } from '../../../src/relay/relay-crypto';
import { useDappRequestStore } from '../../../src/stores/dapp-request.store';
import { createRelayHarness, NOW, RelayHarness } from '../../helpers/relay-harness';

const REUSED = { status: 'failure', error: { code: 'INVALID_REQUEST', message: 'This request id was already used for another transaction. Send it with a new id.' } };

describe('RelayService: an id reused for other content before it is answered', () => {
  let harness: RelayHarness;
  let sessionKey: Uint8Array;
  let sessionTopic: string;

  beforeEach(async () => {
    useDappRequestStore.setState({ queue: [], active: null, inFlight: false });
    harness = createRelayHarness();
    ({ sessionKey, sessionTopic } = await harness.connect());
    harness.service.setRequestHandler(request => useDappRequestStore.getState().enqueue(request));
  });

  afterEach(() => harness.service.stop());

  const request = (params: Record<string, unknown> = {}, expiresAt = NOW + 60_000) => sealRelayMessage(sessionKey, {
    type: 'request', id: 'r1', method: 'sign-transaction', chainId: 'test', expiresAt, params: { messages: [], memo: 'first', ...params },
  });
  const deliver = async (messageId: string, params?: Record<string, unknown>, expiresAt?: number) => {
    harness.client.deliver(sessionTopic, messageId, request(params, expiresAt));
    await new Promise(resolve => setImmediate(resolve));
  };
  const queued = (): DappRequest[] => useDappRequestStore.getState().queue as DappRequest[];
  const sent = () => harness.client.published.filter(item => item.topic === sessionTopic)
    .map(item => openRelayMessage(sessionKey, item.message) as { id: string; response: Record<string, unknown> });
  // The answers sent since the pairing, which itself sent one over the session.
  const answers = () => sent().slice(1).map(message => message.response);
  const answer = () => harness.service.handleCallback(buildCallbackUrl(queued()[0].callbackUrl!, { requestId: 'r1', status: DappResponseStatus.SUCCESS, data: { signedTx: 'FIRST' } }));

  describe('while the first one waits for the user', () => {
    it('refuses the other content at once and still answers the first afterwards', async () => {
      await deliver('m1');
      await deliver('m2', { memo: 'second' });

      expect(queued()).toHaveLength(1);
      expect(answers()).toEqual([expect.objectContaining(REUSED)]);
      expect(harness.client.acked).toContain('m2');
      expect(harness.client.acked).not.toContain('m1');
      expect(harness.repository.getOutbox()).toEqual([]);

      await answer();

      expect(answers()[1]).toMatchObject({ status: 'success', data: { signedTx: 'FIRST' } });
      expect(harness.client.acked).toContain('m1');
    });

    it('leaves the refused message for redelivery when it cannot be sent', async () => {
      await deliver('m1');
      harness.client.failPublish = true;
      await deliver('m2', { memo: 'second' });

      expect(harness.client.acked).not.toContain('m2');

      harness.client.failPublish = false;
      await deliver('m2', { memo: 'second' });

      expect(answers()).toEqual([expect.objectContaining(REUSED)]);
      expect(harness.client.acked).toContain('m2');
    });

    it.each<[string, Record<string, unknown>]>([
      ['the same content', {}],
      ['only another fee', { gasFee: '5ugnot', gasWanted: '10' }],
    ])('takes a retry with %s as the same request', async (_, params) => {
      await deliver('m1');
      await deliver('m2', params);

      expect(queued()).toHaveLength(1);
      expect(answers()).toEqual([]);
      expect(harness.client.acked).toContain('m2');
    });
  });

  describe('while the answer of the first one cannot be sent yet', () => {
    beforeEach(async () => {
      await deliver('m1');
      harness.client.failPublish = true;
      await expect(answer()).rejects.toThrow('offline');
      harness.client.failPublish = false;
      useDappRequestStore.setState({ queue: [] });
    });

    it('refuses other content and keeps the stored answer for the first', async () => {
      const stored = harness.repository.getOutbox();

      await deliver('m2', { memo: 'second' });

      expect(harness.repository.getOutbox()).toEqual(stored);

      expect(answers()).toContainEqual(expect.objectContaining(REUSED));
      expect(harness.client.acked).toContain('m2');
      // The first request comes back and gets its own answer.
      await deliver('m1');

      expect(answers()).toContainEqual(expect.objectContaining({ status: 'success', data: { signedTx: 'FIRST' } }));
      expect(harness.client.acked).toContain('m1');
      expect(queued()).toEqual([]);
    });

    it.each<[string, Record<string, unknown>]>([
      ['the same content', {}],
      ['only another fee', { gasFee: '5ugnot', gasWanted: '10' }],
    ])('sends the stored answer to a retry with %s', async (_, params) => {
      await deliver('m2', params);

      expect(answers()).toEqual([expect.objectContaining({ status: 'success', data: { signedTx: 'FIRST' } })]);
    });
  });

  it.each(['while it waits', 'once its answer is stored'])('keeps the refusal as long as the refused request, %s', async (state) => {
    await deliver('m1');

    if (state === 'once its answer is stored') {
      harness.client.failPublish = true;
      await expect(answer()).rejects.toThrow('offline');
      harness.client.failPublish = false;
    }

    await deliver('m2', { memo: 'second' }, NOW + 30 * 60_000);

    const refusal = sent().findIndex(message => (message.response?.error as { code?: string } | undefined)?.code === 'INVALID_REQUEST');

    expect(harness.client.ttlsOn(sessionTopic, sessionKey, 'response')[refusal]).toBeGreaterThanOrEqual(1800);
  });

  it('refuses the same id with another method', async () => {
    await deliver('m1');
    harness.client.deliver(sessionTopic, 'm2', sealRelayMessage(sessionKey, {
      type: 'request', id: 'r1', method: 'sign-and-broadcast', chainId: 'test', expiresAt: NOW + 60_000, params: { messages: [], memo: 'first' },
    }));
    await new Promise(resolve => setImmediate(resolve));

    expect(answers()).toEqual([expect.objectContaining(REUSED)]);
  });

  it('sends a stored answer as before when it has no digest', async () => {
    await deliver('m1');
    harness.client.failPublish = true;
    await expect(answer()).rejects.toThrow('offline');
    harness.client.failPublish = false;
    harness.repository.saveOutbox(harness.repository.getOutbox().map(({ digest: _digest, ...entry }) => entry));

    await deliver('m2', { memo: 'second' });

    expect(answers()).toEqual([expect.objectContaining({ status: 'success' })]);
  });
});
