import { NavigationProp, ParamListBase } from '@react-navigation/native';
import { useCallback, useEffect, useRef } from 'react';

import { SHEET_ROUTE } from '../components/molecules';

export type OnTopNavigation = Pick<NavigationProp<ParamListBase>, 'isFocused' | 'getState' | 'addListener'>;

// Focused, or (unless `focusedOnly`) covered only by its own sheets.
export const isOnTop = (navigation: OnTopNavigation, routeKey: string, focusedOnly: boolean): boolean => {
  if (navigation.isFocused()) {
    return true;
  }

  if (focusedOnly) {
    return false;
  }

  const routes = navigation.getState()?.routes ?? [];
  const index = routes.findIndex(item => item.key === routeKey);

  return index >= 0 && routes.slice(index + 1).every(item => item.name === SHEET_ROUTE);
};

// Runs a step that leaves the screen now when the screen is on top, else once it is focused again.
// Stack actions apply to the top route, so a screen pushed over it meanwhile (e.g. a dApp request) would be the one removed.
// `relative`: the step pops from the top (goBack, pop), so it also waits for the screen's own sheets to close.
export const useWhenOnTop = (navigation: OnTopNavigation, routeKey: string, { relative = false } = {}): ((step: () => void) => void) => {
  const pendingRef = useRef<(() => void) | null>(null);

  useEffect(() => navigation.addListener('focus', () => {
    const step = pendingRef.current;

    pendingRef.current = null;
    step?.();
  }), [navigation]);

  return useCallback((step: () => void): void => {
    if (isOnTop(navigation, routeKey, relative)) {
      pendingRef.current = null;
      step();
    }
    else {
      pendingRef.current = step;
    }
  }, [navigation, relative, routeKey]);
};
