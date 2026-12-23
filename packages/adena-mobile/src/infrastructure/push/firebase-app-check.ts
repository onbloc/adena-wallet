import { getApp, getApps } from '@react-native-firebase/app';
import { AppCheck, getToken, initializeAppCheck, ReactNativeFirebaseAppCheckProvider } from '@react-native-firebase/app-check';

import { AppCheckTokenSource, NO_APP_CHECK } from '../http/notification-api.client';

// Play Integrity / App Attest in release builds; debug tokens (registered in the Firebase console) otherwise.
// Initialized on first use, so devices that never turn notifications on never attest.
export const createFirebaseAppCheckTokenSource = (): AppCheckTokenSource => {
  if (getApps().length === 0) {
    return NO_APP_CHECK;
  }

  let appCheck: AppCheck | undefined;

  return async () => {
    if (!appCheck) {
      const provider = new ReactNativeFirebaseAppCheckProvider();

      provider.configure({
        android: { provider: __DEV__ ? 'debug' : 'playIntegrity' },
        apple: { provider: __DEV__ ? 'debug' : 'appAttestWithDeviceCheckFallback' },
      });
      appCheck = initializeAppCheck(getApp(), { provider, isTokenAutoRefreshEnabled: false });
    }

    return (await getToken(appCheck)).token;
  };
};
