import type { SavedAddress } from '@common/ai/saved-addresses';
import type { AiAccount } from '@common/provider/ai/ai-context';
import { useQuery } from '@tanstack/react-query';

const NONE: SavedAddress[] = [];

/** The names on this device. They are read again after each answer and are never sent as a list. */
export const useSavedAddresses = ({ key, loadSavedAddresses }: AiAccount): SavedAddress[] => {
  const { data = NONE } = useQuery({
    queryKey: ['ai', key, 'saved-addresses'],
    queryFn: loadSavedAddresses,
    staleTime: 0,
    retry: false,
  });
  return data;
};
