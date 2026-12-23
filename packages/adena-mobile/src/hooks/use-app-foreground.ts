import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

const subscribe = (onChange: () => void): (() => void) => {
  const subscription = AppState.addEventListener('change', onChange);

  return (): void => subscription.remove();
};

// An unknown state counts as foreground, so nothing waits for an event that never comes.
const isForeground = (): boolean => AppState.currentState !== 'inactive' && AppState.currentState !== 'background';

export const useAppForeground = (): boolean => useSyncExternalStore(subscribe, isForeground);
