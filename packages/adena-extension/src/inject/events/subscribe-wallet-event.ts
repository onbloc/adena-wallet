import { EVENT_KEYS, EventKeyType } from '@common/constants/event-key.constant';

type Callback = (message: string) => void;

const subscribed = new WeakMap<object, Map<EventKeyType, Set<Callback>>>();

/**
 * Calls `callback` with each event's payload. Every subscriber on the page
 * receives it; subscribing the same callback again is a no-op.
 */
export const subscribeWalletEvent = (
  target: Pick<Window, 'addEventListener'>,
  eventName: EventKeyType,
  callback: Callback,
): void => {
  const byEvent = subscribed.get(target) ?? new Map<EventKeyType, Set<Callback>>();
  subscribed.set(target, byEvent);
  const callbacks = byEvent.get(eventName) ?? new Set<Callback>();
  byEvent.set(eventName, callbacks);
  if (callbacks.has(callback)) {
    return;
  }
  callbacks.add(callback);

  target.addEventListener(
    EVENT_KEYS[eventName],
    event => callback((event as CustomEvent<string>).detail),
    true,
  );
};
