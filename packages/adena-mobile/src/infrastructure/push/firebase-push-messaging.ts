import { getApps } from '@react-native-firebase/app';
import {
  AuthorizationStatus,
  deleteToken,
  getInitialNotification,
  getMessaging,
  getToken,
  hasPermission,
  isAutoInitEnabled,
  onMessage,
  onNotificationOpenedApp,
  onTokenRefresh,
  RemoteMessage,
  requestPermission,
  setAutoInitEnabled,
} from '@react-native-firebase/messaging';
import { PermissionsAndroid, Platform } from 'react-native';

import { NotificationPermission } from '../../domain/notification';
import NativeAdenaLaunchNotification from '../../native/NativeAdenaLaunchNotification';
import { PushMessage, PushMessaging, UNAVAILABLE_PUSH_MESSAGING } from '../../services/notification.service';

const toPushMessage = (message: RemoteMessage): PushMessage => {
  const data: Record<string, string> = {};

  Object.entries(message.data ?? {}).forEach(([key, value]) => {
    if (typeof value === 'string') {
      data[key] = value;
    }
  });
  return { messageId: message.messageId, title: message.notification?.title, body: message.notification?.body, data };
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

// iOS cold start from a tap: the scene's connection options carry it, not React Native Firebase.
const takeSceneLaunchNotification = async (): Promise<PushMessage | null> => {
  const raw = await NativeAdenaLaunchNotification?.takeLaunchNotification().catch(() => '');
  let parsed: unknown;

  try {
    parsed = raw ? JSON.parse(raw) : null;
  }
  catch {
    return null;
  }

  if (!isRecord(parsed) || !isRecord(parsed.data)) {
    return null;
  }

  const data: Record<string, string> = {};

  Object.entries(parsed.data).forEach(([key, value]) => {
    if (typeof value === 'string') {
      data[key] = value;
    }
  });

  const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

  return { messageId: text(parsed.messageId), title: text(parsed.title), body: text(parsed.body), data };
};

const fromAuthorization = (status: number): NotificationPermission => {
  switch (status) {
    case AuthorizationStatus.AUTHORIZED:
    case AuthorizationStatus.PROVISIONAL:
    case AuthorizationStatus.EPHEMERAL:
      return NotificationPermission.GRANTED;
    case AuthorizationStatus.DENIED:
      return NotificationPermission.DENIED;
    default:
      return NotificationPermission.NOT_DETERMINED;
  }
};

const ANDROID_RUNTIME_PERMISSION_API = 33;

// Android 13+ needs POST_NOTIFICATIONS at runtime; FCM's requestPermission does not prompt there.
const requestAndroidPermission = async (): Promise<void> => {
  if (Number(Platform.Version) >= ANDROID_RUNTIME_PERMISSION_API) {
    await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
  }
};

// FCM on both platforms. Without google-services.json / GoogleService-Info.plist no default app
// exists, and push stays unavailable instead of throwing.
export const createFirebasePushMessaging = (): PushMessaging => {
  if (getApps().length === 0) {
    return { ...UNAVAILABLE_PUSH_MESSAGING, platform: Platform.OS === 'android' ? 'android' : 'ios' };
  }

  const messaging = getMessaging();

  return {
    platform: Platform.OS === 'android' ? 'android' : 'ios',
    getPermission: async () => fromAuthorization(await hasPermission(messaging)),
    // Firebase's requestPermission always reports AUTHORIZED on Android, so read the result back there.
    requestPermission: async (): Promise<NotificationPermission> => {
      if (Platform.OS === 'android') {
        await requestAndroidPermission();
        return fromAuthorization(await hasPermission(messaging));
      }

      return fromAuthorization(await requestPermission(messaging));
    },
    // Auto-init is off in firebase.json, so no FCM id is created before the user opts in.
    getToken: async (): Promise<string> => {
      if (!isAutoInitEnabled(messaging)) {
        await setAutoInitEnabled(messaging, true);
      }

      return getToken(messaging);
    },
    deleteToken: async (): Promise<void> => {
      await deleteToken(messaging);
      await setAutoInitEnabled(messaging, false);
    },
    onTokenRefresh: listener => onTokenRefresh(messaging, listener),
    onForegroundMessage: listener => onMessage(messaging, message => listener(toPushMessage(message))),
    onNotificationOpened: listener => onNotificationOpenedApp(messaging, message => listener(toPushMessage(message))),
    getInitialNotification: async (): Promise<PushMessage | null> => {
      const message = await getInitialNotification(messaging);
      // Taken either way, so a later read cannot replay it.
      const fromScene = Platform.OS === 'ios' ? await takeSceneLaunchNotification() : null;

      return message ? toPushMessage(message) : fromScene;
    },
  };
};
