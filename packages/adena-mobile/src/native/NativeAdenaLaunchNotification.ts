import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

// iOS only: the notification whose tap launched the scene (UIScene.ConnectionOptions.notificationResponse),
// which neither React Native nor React Native Firebase forwards. Read once.
export interface Spec extends TurboModule {
  // JSON of { messageId?, title?, body?, data }, or '' when the launch was not a notification tap.
  takeLaunchNotification(): Promise<string>;
}

export default TurboModuleRegistry.get<Spec>('AdenaLaunchNotification');
