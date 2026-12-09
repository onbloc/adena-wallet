import { Linking, Platform } from 'react-native';

import NativeAdenaInjectSheet from '../native/NativeAdenaInjectSheet';
import { isRelayCallbackUrl } from '../relay/relay-protocol';

// Answers to relay requests go back over the relay instead of opening a link.
let relayCallbackHandler: ((callbackUrl: string) => Promise<void>) | null = null;

export const setRelayCallbackHandler = (handler: typeof relayCallbackHandler): void => {
  relayCallbackHandler = handler;
};

// Answers a request presented in the main app. On Android these come only from a QR scan, so there is no
// verified caller: the callback may open only a BROWSABLE target, as for the inject sheet.
export const openDappCallback = async (callbackUrl: string): Promise<void> => {
  if (isRelayCallbackUrl(callbackUrl)) {
    await relayCallbackHandler?.(callbackUrl);
    return;
  }

  if (Platform.OS === 'android') {
    NativeAdenaInjectSheet?.openBrowsable(callbackUrl);
    return;
  }

  await Linking.openURL(callbackUrl).catch(() => undefined);
};
