import { useCallback, useSyncExternalStore } from 'react';

import { useContainer } from '../di/container-provider';
import { Favorites } from '../repositories/favorite.repository';

// Live favorites of one network; re-renders whenever a token or collection is starred or unstarred.
export const useFavorites = (networkId: string): Favorites => {
  const { favoriteService } = useContainer();
  const subscribe = useCallback((listener: () => void) => favoriteService.subscribe(listener), [favoriteService]);
  const getSnapshot = useCallback(() => favoriteService.get(networkId), [favoriteService, networkId]);

  return useSyncExternalStore(subscribe, getSnapshot);
};
