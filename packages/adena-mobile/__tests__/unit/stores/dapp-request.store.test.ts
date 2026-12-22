import { DappMethod, DappRequest } from '../../../src/domain/dapp';
import { MAX_QUEUED_DAPP_REQUESTS, useDappRequestStore } from '../../../src/stores/dapp-request.store';

const request: DappRequest = { requestId: 'r', method: DappMethod.CONNECT, callbackUrl: 'x://', callbackOrigin: 'x:', dapp: { name: 'X' }, receivedAt: 0 };
const initial = useDappRequestStore.getState();

beforeEach(() => useDappRequestStore.setState(initial, true));

describe('useDappRequestStore', () => {
  it('starts empty', () => {
    expect(useDappRequestStore.getState()).toMatchObject({ queue: [], active: null, inFlight: false });
  });

  it('enqueues unique urls up to the limit', () => {
    const { enqueue } = useDappRequestStore.getState();

    for (let index = 0; index < MAX_QUEUED_DAPP_REQUESTS; index++) {
      expect(enqueue(`u${index}`)).toBe('queued');
    }

    expect(enqueue('u0')).toBe('queued');
    expect(enqueue('overflow')).toBe('full');
    expect(useDappRequestStore.getState().queue).toEqual(['u0', 'u1', 'u2', 'u3', 'u4']);
  });

  it('queues parsed relay requests once per origin and id, and requeues them', () => {
    const state = useDappRequestStore.getState();
    const relayed: DappRequest = { ...request, requestId: 'relay-1', callbackOrigin: 'https://app.example' };

    expect(state.enqueue(relayed)).toBe('queued');
    expect(state.enqueue({ ...relayed, receivedAt: 5 })).toBe('queued');
    expect(state.enqueue('relay-1')).toBe('queued');
    expect(useDappRequestStore.getState().queue).toEqual([relayed, 'relay-1']);

    state.dequeue();
    state.setActive({ request: relayed });
    expect(state.enqueue(relayed)).toBe('queued');
    state.requeueActive();
    expect(useDappRequestStore.getState().queue).toEqual([relayed, 'relay-1']);
  });

  it('keeps requests with the same origin and id from different relay sessions apart', () => {
    const state = useDappRequestStore.getState();
    const fromA: DappRequest = { ...request, requestId: '1', callbackOrigin: 'https://app.example', callbackUrl: `adena://relay/${'a'.repeat(64)}` };
    const fromB: DappRequest = { ...fromA, callbackUrl: `adena://relay/${'b'.repeat(64)}` };

    expect(state.enqueue(fromA)).toBe('queued');
    expect(state.enqueue(fromB)).toBe('queued');
    expect(useDappRequestStore.getState().queue).toEqual([fromA, fromB]);

    state.dequeue();
    state.setActive({ request: fromA });
    expect(state.enqueue(fromA)).toBe('queued');
    expect(state.enqueue({ ...fromB })).toBe('queued');
    expect(useDappRequestStore.getState().queue).toEqual([fromB]);
  });

  it('treats the active url as already queued', () => {
    const state = useDappRequestStore.getState();

    state.setActive({ url: 'a', request });
    expect(state.enqueue('a')).toBe('queued');
    expect(useDappRequestStore.getState().queue).toEqual([]);
  });

  it('dequeues in FIFO order', () => {
    const state = useDappRequestStore.getState();

    expect(state.dequeue()).toBeNull();
    state.enqueue('a');
    state.enqueue('b');
    expect(state.dequeue()).toBe('a');
    expect(state.dequeue()).toBe('b');
    expect(state.dequeue()).toBeNull();
  });

  it('resets inFlight when the active request changes', () => {
    const state = useDappRequestStore.getState();

    state.setActive({ url: 'a', request });
    state.setInFlight(true);
    expect(useDappRequestStore.getState().inFlight).toBe(true);
    state.setActive(null);
    expect(useDappRequestStore.getState()).toMatchObject({ active: null, inFlight: false });
  });

  it('requeues the active request at the head', () => {
    const state = useDappRequestStore.getState();

    state.enqueue('b');
    state.setActive({ url: 'a', request });
    state.requeueActive();
    expect(useDappRequestStore.getState()).toMatchObject({ active: null, queue: ['a', 'b'] });
  });

  it('does not requeue without an active request or while in flight', () => {
    const state = useDappRequestStore.getState();

    state.requeueActive();
    expect(useDappRequestStore.getState().queue).toEqual([]);

    state.setActive({ url: 'a', request });
    state.setInFlight(true);
    state.requeueActive();
    expect(useDappRequestStore.getState()).toMatchObject({ active: { url: 'a' }, queue: [] });
  });

  it.each<[string, 'queue' | 'active']>([['is queued', 'queue'], ['is shown', 'active']])('tells other content apart while the first request %s', (_, where) => {
    const state = useDappRequestStore.getState();
    const first: DappRequest = {
      requestId: 'r1',
      method: 'sign-transaction',
      callbackOrigin: 'https://a.example',
      callbackUrl: 'adena://relay/t',
      accountId: 'account',
      dapp: { name: 'A' },
      chainId: 'test',
      messages: [],
      memo: 'first',
      receivedAt: 1,
    };

    if (where === 'active') {
      state.setActive({ request: first });
    }
    else {
      state.enqueue(first);
    }

    expect(state.enqueue({ ...first, receivedAt: 2, gasFee: '5ugnot' })).toBe('queued');
    expect(state.enqueue({ ...first, memo: 'second' })).toBe('conflict');
    expect(state.enqueue({ ...first, method: 'sign-and-broadcast' })).toBe('conflict');
    expect(useDappRequestStore.getState().queue).toHaveLength(where === 'queue' ? 1 : 0);
  });
});
