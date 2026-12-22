import { buildCallbackUrl } from '../../../src/deeplink/dapp-protocol';
import { DappRequest, DappResponseStatus } from '../../../src/domain/dapp';
import { openRelayMessage, sealRelayMessage } from '../../../src/relay/relay-crypto';
import { useDappRequestStore } from '../../../src/stores/dapp-request.store';
import { createRelayHarness, NOW, RelayHarness } from '../../helpers/relay-harness';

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

  const request = (params: Record<string, unknown> = {}) => sealRelayMessage(sessionKey, {
    type: 'request', id: 'r1', method: 'sign-transaction', chainId: 'test', expiresAt: NOW + 60_000, params: { messages: [], memo: 'first', ...params },
  });
  const deliver = async (messageId: string, params?: Record<string, unknown>) => {
    harness.client.deliver(sessionTopic, messageId, request(params));
    await new Promise(resolve => setImmediate(resolve));
  };
  const queued = (): DappRequest[] => useDappRequestStore.getState().queue as DappRequest[];
  const sent = () => harness.client.published.filter(item => item.topic === sessionTopic)
    .map(item => openRelayMessage(sessionKey, item.message) as { id: string; response: Record<string, unknown> });
  // The answers sent since the pairing, which itself sent one over the session.
  const answers = () => sent().slice(1).map(message => message.response);
  const answer = () => harness.service.handleCallback(buildCallbackUrl(queued()[0].callbackUrl!, { requestId: 'r1', status: DappResponseStatus.SUCCESS, data: { signedTx: 'FIRST' } }));

  // The wire format cannot tell two submissions with one id apart, so the id gets a single terminal answer.
  it.each<[string, Record<string, unknown>]>([
    ['the same content', {}],
    ['only another fee', { gasFee: '5ugnot', gasWanted: '10' }],
    ['other content', { memo: 'second' }],
  ])('answers the first request only, while a second with %s waits', async (_, params) => {
    await deliver('m1');
    await deliver('m2', params);

    expect(queued()).toHaveLength(1);
    expect(queued()[0]).toMatchObject({ memo: 'first' });
    expect(answers()).toEqual([]);
    expect(harness.client.acked).toContain('m2');
    expect(harness.client.acked).not.toContain('m1');

    await answer();

    expect(answers()).toEqual([expect.objectContaining({ status: 'success', data: { signedTx: 'FIRST' } })]);
    expect(harness.client.acked).toContain('m1');
  });

  it('sends the stored answer, and nothing else, for other content under an id whose answer is unsent', async () => {
    await deliver('m1');
    harness.client.failPublish = true;
    await expect(answer()).rejects.toThrow('offline');
    harness.client.failPublish = false;
    useDappRequestStore.setState({ queue: [] });

    await deliver('m2', { memo: 'second' });

    expect(answers()).toEqual([expect.objectContaining({ status: 'success', data: { signedTx: 'FIRST' } })]);
    expect(queued()).toEqual([]);
  });
});
