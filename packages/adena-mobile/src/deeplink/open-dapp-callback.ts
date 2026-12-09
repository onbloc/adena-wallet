import { Linking, Platform } from 'react-native';

import NativeAdenaInjectSheet from '../native/NativeAdenaInjectSheet';

// Answers a request presented in the main app. On Android these come only from a QR scan, so there is no
// verified caller: the callback may open only a BROWSABLE target, as for the inject sheet.
export const openDappCallback = async (callbackUrl: string): Promise<void> => {
  if (Platform.OS === 'android') {
    NativeAdenaInjectSheet?.openBrowsable(callbackUrl);
    return;
  }

  await Linking.openURL(callbackUrl).catch(() => undefined);
};
