import { Platform } from 'react-native';

import NativeAdenaInjectSheet from '../native/NativeAdenaInjectSheet';
import { isRelayPairingUrl } from '../relay/relay-protocol';
import { isAdenaLink } from './dapp-protocol';

// Opens Adena for the requests waiting on the relay. It names no session: other apps can see a link, and a topic is
// the only secret needed to publish on it.
export const OPEN_HOST = 'open';

// Links a web page on this phone opens; what they ask for arrives, and is answered, over the relay.
export const isBrowserLink = (url: string): boolean => isRelayPairingUrl(url) || isAdenaLink(url, OPEN_HOST);

// Set while Adena is in front because of such a link: once the page is answered, the user belongs back there.
let openedByBrowser = false;
// Set once the user answered but the relay has not taken it: only then does a later send take them back.
let returnOnceSent = false;

export const markOpenedByBrowser = (opened: boolean): void => {
  openedByBrowser = opened;
  returnOnceSent = false;
};

export const markReturnOnceSent = (): void => {
  returnOnceSent = openedByBrowser;
};

export const isReturnOnceSent = (): boolean => returnOnceSent;

export const isOpenedByBrowser = (): boolean => openedByBrowser;

// Puts Adena behind the browser. False where the system has no way back (iOS), so the user has to be told.
export const returnToBrowser = (): boolean => {
  markOpenedByBrowser(false);

  if (Platform.OS !== 'android' || !NativeAdenaInjectSheet) {
    return false;
  }

  NativeAdenaInjectSheet.moveAppToBack();
  return true;
};
