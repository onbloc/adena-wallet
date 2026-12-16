import { NavigatorScreenParams } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useRef } from 'react';

import { SHEET_ROUTE } from '../components/molecules';
import { MainStackParamList, MainTabParamList } from '../navigation/types';

type MainNavigation<R extends keyof MainStackParamList> = NativeStackNavigationProp<MainStackParamList, R>;

export interface LeaveOptions {
  // Runs as the screen actually leaves.
  onLeave?: () => void;
  // The wallet home tab to land on.
  tab?: NonNullable<MainTabParamList['Wallet']>['tab'];
}

const walletTarget = (tab: LeaveOptions['tab']): NavigatorScreenParams<MainTabParamList> =>
  (tab ? { screen: 'Wallet', params: { tab } } : { screen: 'Wallet' });

// Focused, or covered only by its own sheets; a screen pushed over it (e.g. a deep-linked dApp request) must keep its own close path.
const isOnTop = <R extends keyof MainStackParamList>(navigation: MainNavigation<R>, routeKey: string): boolean => {
  if (navigation.isFocused()) {
    return true;
  }

  const routes = navigation.getState()?.routes ?? [];
  const index = routes.findIndex(item => item.key === routeKey);

  return index >= 0 && routes.slice(index + 1).every(item => item.name === SHEET_ROUTE);
};

// Returns leave(): back to the wallet home now if the screen is on top, else once it regains focus, so a
// screen above it (e.g. a dApp request) is never popped. A later call replaces a pending one.
export const useLeaveWhenOnTop = <R extends keyof MainStackParamList>(navigation: MainNavigation<R>, routeKey: string): ((options?: LeaveOptions) => void) => {
  const pendingRef = useRef<LeaveOptions | null>(null);

  useEffect(() => navigation.addListener('focus', () => {
    const pending = pendingRef.current;

    if (pending) {
      pendingRef.current = null;
      pending.onLeave?.();
      navigation.popTo('Main', walletTarget(pending.tab));
    }
  }), [navigation]);

  return useCallback((options: LeaveOptions = {}): void => {
    if (isOnTop(navigation, routeKey)) {
      pendingRef.current = null;
      options.onLeave?.();
      navigation.popTo('Main', walletTarget(options.tab));
    }
    else {
      pendingRef.current = options;
    }
  }, [navigation, routeKey]);
};
