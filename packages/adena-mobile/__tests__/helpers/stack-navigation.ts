import { PendingSettlement, PendingSettlementFeed } from '../../src/services/transaction.service';

// Native-stack navigation stand-in for a screen that another route (e.g. a deep-linked dApp request) can cover.
export const createStackNavigation = (routeKey: string) => {
  const listeners = new Map<string, Set<() => void>>();
  let covering: string | null = null;

  return {
    goBack: jest.fn(),
    popTo: jest.fn(),
    popToTop: jest.fn(),
    navigate: jest.fn(),
    setParams: jest.fn(),
    setOptions: jest.fn(),
    addListener: jest.fn((event: string, callback: () => void) => {
      const set = listeners.get(event) ?? new Set();

      set.add(callback);
      listeners.set(event, set);
      return (): void => {
        set.delete(callback);
      };
    }),
    isFocused: (): boolean => covering === null,
    getState: () => ({ routes: [{ key: 'main', name: 'Main' }, { key: routeKey, name: 'Screen' }, ...(covering ? [{ key: 'over', name: covering }] : [])] }),
    cover: (name: string): void => {
      covering = name;
    },
    // The covering route closed, so the screen regains focus.
    uncover: (): void => {
      covering = null;
      listeners.get('focus')?.forEach(callback => callback());
    },
  };
};

// Stands in for TransactionService.onPendingSettled; `publish` is what any reconcile (e.g. a dApp approval) sends.
export const createSettlementFeed = () => {
  const feed = new PendingSettlementFeed();

  return {
    onPendingSettled: jest.fn((listener: (settlement: PendingSettlement) => void) => feed.subscribe(listener)),
    publish: (settlement: PendingSettlement): void => feed.publish(settlement),
  };
};
