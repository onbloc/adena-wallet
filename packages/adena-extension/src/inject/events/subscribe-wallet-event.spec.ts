import { EVENT_KEYS } from '@common/constants/event-key.constant';

import { subscribeWalletEvent } from './subscribe-wallet-event';

const emit = (target: EventTarget, key: string, detail: string): void => {
  target.dispatchEvent(new CustomEvent(key, { detail }));
};

describe('subscribeWalletEvent', () => {
  it('delivers each event to every subscriber, not only the first one', () => {
    const target = new EventTarget();
    const first = vi.fn();
    const second = vi.fn();
    const pageListener = vi.fn();

    subscribeWalletEvent(target, 'changedAccount', first);
    subscribeWalletEvent(target, 'changedAccount', second);
    target.addEventListener(EVENT_KEYS.changedAccount, pageListener);
    emit(target, EVENT_KEYS.changedAccount, 'g1next');

    expect(first).toHaveBeenCalledWith('g1next');
    expect(second).toHaveBeenCalledWith('g1next');
    expect(pageListener).toHaveBeenCalledTimes(1);
  });

  it('keeps later subscribers working across repeated events', () => {
    const target = new EventTarget();
    const stale = vi.fn();
    const current = vi.fn();

    subscribeWalletEvent(target, 'changedAccount', stale);
    emit(target, EVENT_KEYS.changedAccount, 'g1a');
    subscribeWalletEvent(target, 'changedAccount', current);
    emit(target, EVENT_KEYS.changedAccount, 'g1b');

    expect(stale.mock.calls).toEqual([['g1a'], ['g1b']]);
    expect(current.mock.calls).toEqual([['g1b']]);
  });

  it('only listens to the requested event', () => {
    const target = new EventTarget();
    const onNetwork = vi.fn();

    subscribeWalletEvent(target, 'changedNetwork', onNetwork);
    emit(target, EVENT_KEYS.changedAccount, 'g1a');
    emit(target, EVENT_KEYS.changedNetwork, 'gnoland1');

    expect(onNetwork.mock.calls).toEqual([['gnoland1']]);
  });

  it('ignores a repeated subscription of the same callback', () => {
    const target = new EventTarget();
    const callback = vi.fn();

    subscribeWalletEvent(target, 'changedAccount', callback);
    subscribeWalletEvent(target, 'changedAccount', callback);
    subscribeWalletEvent(target, 'changedNetwork', callback);
    emit(target, EVENT_KEYS.changedAccount, 'g1a');

    expect(callback.mock.calls).toEqual([['g1a']]);
  });
});
