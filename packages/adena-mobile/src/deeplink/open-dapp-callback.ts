import { Linking, Platform } from 'react-native';

import NativeAdenaInjectSheet from '../native/NativeAdenaInjectSheet';
import { isRelayCallbackUrl } from '../relay/relay-protocol';

// Answers to relay requests go back over the relay instead of opening a link.
let relayCallbackHandler: ((callbackUrl: string) => Promise<void>) | null = null;

export const setRelayCallbackHandler = (handler: typeof relayCallbackHandler): void => {
  relayCallbackHandler = handler;
};

// Linking cannot choose who opens a link, so a pinned answer goes through it only as https on iOS: to the app associated
// with the callback's domain, else to that site in the browser. Success does not show that an app received it.
export const openByLink = (callbackUrl: string, pinnedOnly: boolean): Promise<boolean> => {
  if (pinnedOnly && !(Platform.OS === 'ios' && /^https:/i.test(callbackUrl))) {
    return Promise.resolve(false);
  }

  return Linking.openURL(callbackUrl).then(() => true, () => false);
};

// Answers a request presented in the main app; false when nothing could open the callback. On Android these come
// only from a QR scan, so there is no verified caller: the callback may open only a BROWSABLE target, and a
// pinnedOnly https answer only the default browser, which must still be recipientPackage when one is given.
export const openDappCallback = async (callbackUrl: string, pinnedOnly = false, recipientPackage: string | null = null): Promise<boolean> => {
  if (isRelayCallbackUrl(callbackUrl)) {
    // The relay keeps an unsent answer and retries it.
    await relayCallbackHandler?.(callbackUrl);
    return true;
  }

  if (Platform.OS === 'android') {
    return (await Promise.resolve(NativeAdenaInjectSheet?.openBrowsable(callbackUrl, pinnedOnly, recipientPackage)).catch(() => false)) === true;
  }

  return openByLink(callbackUrl, pinnedOnly);
};
