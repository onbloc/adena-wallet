import { Platform } from 'react-native';

import NativeAdenaInjectSheet from '../native/NativeAdenaInjectSheet';
import { isRelayCallbackUrl } from '../relay/relay-protocol';
import { AnswerTarget, isPinnedByTransport } from './answer-target';

export { PACKAGE_NAME_PATTERN } from './answer-target';

// Android 12 (API 31) opens https links only in a browser or an app the domain verified.
const VERIFIED_WEB_LINKS_API = 31;

const launcherOpens = (callbackUrl: string, callerPackage: string): boolean => {
  try {
    return NativeAdenaInjectSheet?.canOpenInPackage(callbackUrl, callerPackage) === true;
  }
  catch {
    return false;
  }
};

// True when no app but the requester can receive an answer sent to the callback. Any app can register an app scheme,
// so it counts only on Android when the launching package opens it itself (native then sends it there only).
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
    return Number(Platform.Version) >= VERIFIED_WEB_LINKS_API;
  }

  return Boolean(callerPackage) && launcherOpens(callbackUrl, callerPackage!);
};
