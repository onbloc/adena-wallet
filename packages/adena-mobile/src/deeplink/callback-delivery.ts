import { Platform } from 'react-native';

import NativeAdenaInjectSheet from '../native/NativeAdenaInjectSheet';
import { isRelayCallbackUrl } from '../relay/relay-protocol';
import { AnswerTarget, ConnectRecipient, isPinnedByTransport, UNVERIFIED_RECIPIENT } from './answer-target';

export { PACKAGE_NAME_PATTERN } from './answer-target';

const launcherOpens = (callbackUrl: string, callerPackage: string): boolean => {
  try {
    return NativeAdenaInjectSheet?.canOpenInPackage(callbackUrl, callerPackage) === true;
  }
  catch {
    return false;
  }
};

// True when no app but the requester can receive an answer sent to the callback. On Android any app can register an
// app scheme, so it counts only when the launching package opens it itself (native then sends it there only);
// unconfirmed (e.g. hidden by package visibility) means not pinned. Android https is never pinned: intent resolution
// finds an app that opens the link (native sends a signed answer only to the resolved browser), not who it is.
export const isAnswerPinned = (target: AnswerTarget): boolean => {
  const { callbackUrl, callerPackage } = target;

  if (!callbackUrl) {
    return false;
  }

  if (isRelayCallbackUrl(callbackUrl)) {
    return true;
  }

  if (Platform.OS !== 'android') {
    return isPinnedByTransport(target);
  }

  if (/^https:/i.test(callbackUrl)) {
    return false;
  }

  return Boolean(callerPackage) && launcherOpens(callbackUrl, callerPackage!);
};

const defaultBrowser = (): string | null => {
  try {
    return NativeAdenaInjectSheet?.getDefaultBrowser() ?? null;
  }
  catch {
    return null;
  }
};

// The session key is issued only when the answer reaches the requester alone: a relay pairing, an https callback (only
// the callback's origin gets it: on Android in the default browser, on iOS in its associated app or the browser), or an
// Android app scheme the launching package opens itself.
export const connectRecipientOf = (target: AnswerTarget): ConnectRecipient => {
  const { callbackUrl, callerPackage } = target;

  if (Platform.OS !== 'android' || !callbackUrl || !/^https:/i.test(callbackUrl)) {
    return isAnswerPinned(target) ? { callerPackage } : { refusal: UNVERIFIED_RECIPIENT };
  }

  const browser = defaultBrowser();

  if (!browser) {
    return { refusal: 'Set a default browser on this device and connect again.' };
  }

  return callerPackage && callerPackage !== browser
    ? { refusal: 'Open this site in your default browser and connect again.' }
    : { callerPackage: browser };
};
