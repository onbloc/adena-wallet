import type { SavedAddress, SavedAddressList } from '@common/ai/saved-addresses';
import type { AiAccount } from '@common/provider/ai/ai-context';
import { useQuery } from '@tanstack/react-query';

const NONE: SavedAddress[] = [];

const useSavedAddressList = ({ key, loadSavedAddresses }: AiAccount): SavedAddressList | undefined => {
  const { data } = useQuery({
    queryKey: ['ai', key, 'saved-addresses'],
    queryFn: loadSavedAddresses,
    staleTime: 0,
    retry: false,
  });
  return data;
};

/** Undefined until they are read, and when they cannot all be. */
export const useReadSavedAddresses = (account: AiAccount): SavedAddress[] | undefined => {
  const list = useSavedAddressList(account);
  return list?.complete ? list.entries : undefined;
};

/** The names on this device. They are read again after each answer and are never sent as a list. */
export const useSavedAddresses = (account: AiAccount): SavedAddress[] => useSavedAddressList(account)?.entries ?? NONE;
