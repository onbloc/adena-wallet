import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useRef } from 'react';

import { SHEET_ROUTE } from '../components/molecules';
import { MainStackParamList } from '../navigation/types';

type MainNavigation<R extends keyof MainStackParamList> = NativeStackNavigationProp<MainStackParamList, R>;

// Focused, or covered only by its own sheets; a screen pushed over it (e.g. a deep-linked dApp request) must keep its own close path.
const isOnTop = <R extends keyof MainStackParamList>(navigation: MainNavigation<R>, routeKey: string): boolean => {
  if (navigation.isFocused()) {
    return true;
  }

  const routes = navigation.getState()?.routes ?? [];
  const index = routes.findIndex(item => item.key === routeKey);

  return index >= 0 && routes.slice(index + 1).every(item => item.name === SHEET_ROUTE);
};

// Returns leave(): back to the wallet home now if the screen is on top, else once it regains focus.
// `onLeave` runs as the screen actually leaves.
export const useLeaveWhenOnTop = <R extends keyof MainStackParamList>(navigation: MainNavigation<R>, routeKey: string): ((onLeave?: () => void) => void) => {
  const pendingRef = useRef<{ onLeave?: () => void } | null>(null);

  useEffect(() => navigation.addListener('focus', () => {
    const pending = pendingRef.current;

    if (pending) {
      pendingRef.current = null;
      pending.onLeave?.();
      navigation.popTo('Main', { screen: 'Wallet' });
    }
  }), [navigation]);

  return useCallback((onLeave?: () => void): void => {
    if (isOnTop(navigation, routeKey)) {
      pendingRef.current = null;
      onLeave?.();
      navigation.popTo('Main', { screen: 'Wallet' });
    }
    else {
      pendingRef.current = { onLeave };
    }
  }, [navigation, routeKey]);
};
