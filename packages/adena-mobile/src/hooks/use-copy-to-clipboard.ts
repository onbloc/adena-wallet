import Clipboard from '@react-native-clipboard/clipboard';
import { useCallback } from 'react';

import { useToastStore } from '../stores/toast.store';
import { cancelNativeExpiry } from './use-sensitive-clipboard';

export type CopyToClipboard = (value: string, message?: string) => void;

export const useCopyToClipboard = (): CopyToClipboard => {
  const showToast = useToastStore(state => state.show);

  return useCallback((value: string, message = 'Address copied') => {
    Clipboard.setString(value);
    // This copy replaced any secret, whose pending expiry could otherwise clear it.
    cancelNativeExpiry();
    showToast(message, 'success');
  }, [showToast]);
};
