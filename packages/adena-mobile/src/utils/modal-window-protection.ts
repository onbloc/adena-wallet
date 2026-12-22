import { Platform } from 'react-native';

import NativeAdenaWindowProtection from '../native/NativeAdenaWindowProtection';

// A Modal's `onShow`: its dialog window, which has no obscured-touch filter of its own, exists only then.
export const protectModalWindow = (): void => {
  if (Platform.OS !== 'android') {
    return;
  }

  try {
    NativeAdenaWindowProtection?.filterObscuredTouchesInAllWindows();
  }
  catch {
    // The dialog stays usable without the filter.
  }
};
