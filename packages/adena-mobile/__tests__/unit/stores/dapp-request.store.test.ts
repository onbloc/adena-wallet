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
      expect(enqueue(`u${index}`)).toBe(true);
    }

    expect(enqueue('u0')).toBe(true);
    expect(enqueue('overflow')).toBe(false);
    expect(useDappRequestStore.getState().queue).toEqual(['u0', 'u1', 'u2', 'u3', 'u4']);
  });

  it('queues parsed relay requests once per origin and id, and requeues them', () => {
    const state = useDappRequestStore.getState();
    const relayed: DappRequest = { ...request, requestId: 'relay-1', callbackOrigin: 'https://app.example' };

    expect(state.enqueue(relayed)).toBe(true);
    expect(state.enqueue({ ...relayed, receivedAt: 5 })).toBe(true);
    expect(state.enqueue('relay-1')).toBe(true);
    expect(useDappRequestStore.getState().queue).toEqual([relayed, 'relay-1']);

    state.dequeue();
    state.setActive({ request: relayed });
    expect(state.enqueue(relayed)).toBe(true);
    state.requeueActive();
    expect(useDappRequestStore.getState().queue).toEqual([relayed, 'relay-1']);
  });

  it('keeps requests with the same origin and id from different relay sessions apart', () => {
    const state = useDappRequestStore.getState();
    const fromA: DappRequest = { ...request, requestId: '1', callbackOrigin: 'https://app.example', callbackUrl: `adena://relay/${'a'.repeat(64)}` };
    const fromB: DappRequest = { ...fromA, callbackUrl: `adena://relay/${'b'.repeat(64)}` };

    expect(state.enqueue(fromA)).toBe(true);
    expect(state.enqueue(fromB)).toBe(true);
    expect(useDappRequestStore.getState().queue).toEqual([fromA, fromB]);

    state.dequeue();
    state.setActive({ request: fromA });
    expect(state.enqueue(fromA)).toBe(true);
    expect(state.enqueue({ ...fromB })).toBe(true);
    expect(useDappRequestStore.getState().queue).toEqual([fromB]);
  });

  it('treats the active url as already queued', () => {
    const state = useDappRequestStore.getState();

    state.setActive({ url: 'a', request });
    expect(state.enqueue('a')).toBe(true);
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
});
