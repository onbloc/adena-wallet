import type { SavedAddress } from '@common/ai/saved-addresses';
import type { AiAccount } from '@common/provider/ai/ai-context';
import { useQuery } from '@tanstack/react-query';

const NONE: SavedAddress[] = [];

/** Undefined until they are read, and when they cannot be. */
export const useReadSavedAddresses = ({ key, loadSavedAddresses }: AiAccount): SavedAddress[] | undefined => {
  const { data } = useQuery({
    queryKey: ['ai', key, 'saved-addresses'],
    queryFn: loadSavedAddresses,
    staleTime: 0,
    retry: false,
  });
  return data;
};

/** The names on this device. They are read again after each answer and are never sent as a list. */
export const useSavedAddresses = (account: AiAccount): SavedAddress[] => useReadSavedAddresses(account) ?? NONE;
