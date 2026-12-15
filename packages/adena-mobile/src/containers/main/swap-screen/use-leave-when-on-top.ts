import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useRef } from 'react';

import { SHEET_ROUTE } from '../../../components/molecules';
import { MainStackParamList } from '../../../navigation/types';

type SwapNavigation = NativeStackNavigationProp<MainStackParamList, 'Swap'>;

// Focused, or covered only by its own sheets; a screen pushed over it (e.g. a deep-linked dApp request) must keep its own close path.
const isOnTop = (navigation: SwapNavigation, routeKey: string): boolean => {
  if (navigation.isFocused()) {
    return true;
  }

  const routes = navigation.getState()?.routes ?? [];
  const index = routes.findIndex(item => item.key === routeKey);

  return index >= 0 && routes.slice(index + 1).every(item => item.name === SHEET_ROUTE);
};

// Returns leave(): back to the wallet home now if the swap is on top, else once it regains focus.
export const useLeaveWhenOnTop = (navigation: SwapNavigation, routeKey: string): (() => void) => {
  const pendingRef = useRef(false);

  useEffect(() => navigation.addListener('focus', () => {
    if (pendingRef.current) {
      pendingRef.current = false;
      navigation.popTo('Main', { screen: 'Wallet' });
    }
  }), [navigation]);

  return useCallback((): void => {
    if (isOnTop(navigation, routeKey)) {
      navigation.popTo('Main', { screen: 'Wallet' });
    }
    else {
      pendingRef.current = true;
    }
  }, [navigation, routeKey]);
};
