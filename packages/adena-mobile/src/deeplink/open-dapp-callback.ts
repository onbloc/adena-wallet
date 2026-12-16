import { Linking, Platform } from 'react-native';

import NativeAdenaInjectSheet from '../native/NativeAdenaInjectSheet';
import { isRelayCallbackUrl } from '../relay/relay-protocol';

// Answers to relay requests go back over the relay instead of opening a link.
let relayCallbackHandler: ((callbackUrl: string) => Promise<void>) | null = null;

export const setRelayCallbackHandler = (handler: typeof relayCallbackHandler): void => {
  relayCallbackHandler = handler;
};

// Answers a request presented in the main app; false when nothing could open the callback. On Android these come
// only from a QR scan, so there is no verified caller: the callback may open only a BROWSABLE target.
export const openDappCallback = async (callbackUrl: string): Promise<boolean> => {
  if (isRelayCallbackUrl(callbackUrl)) {
    // The relay keeps an unsent answer and retries it.
    await relayCallbackHandler?.(callbackUrl);
    return true;
  }

  if (Platform.OS === 'android') {
    return (await Promise.resolve(NativeAdenaInjectSheet?.openBrowsable(callbackUrl)).catch(() => false)) === true;
  }

  return Linking.openURL(callbackUrl).then(() => true, () => false);
};
