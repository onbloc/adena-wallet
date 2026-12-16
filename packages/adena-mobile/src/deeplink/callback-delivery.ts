import { Platform } from 'react-native';

import NativeAdenaInjectSheet from '../native/NativeAdenaInjectSheet';
import { isRelayCallbackUrl } from '../relay/relay-protocol';
import { AnswerTarget, isPinnedByTransport } from './answer-target';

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
