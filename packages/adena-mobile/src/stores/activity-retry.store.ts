import { create } from 'zustand';

interface ActivityRetryState {
  // The page count at the moment a next-page fetch failed, keyed by query scope
  // (account/network/filter) so every observer of the same query (e.g. the Home tab preview
  // and the main Activity tab) agrees on whether it is still remembered.
  failedAtPages: Record<string, number>;
  markFailed: (scope: string, pagesLoaded: number) => void;
  clear: (scope: string) => void;
}

export const useActivityRetryStore = create<ActivityRetryState>(set => ({
  failedAtPages: {},
  markFailed: (scope, pagesLoaded): void => set(state => ({ failedAtPages: { ...state.failedAtPages, [scope]: pagesLoaded } })),
  clear: (scope): void => set((state) => {
    if (!(scope in state.failedAtPages)) {
      return state;
    }

    const failedAtPages = { ...state.failedAtPages };

    delete failedAtPages[scope];

    return { failedAtPages };
  }),
}));
