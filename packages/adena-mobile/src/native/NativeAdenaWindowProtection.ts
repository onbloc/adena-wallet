import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

// Android-only: extends the activity's obscured-touch filter to dialog windows, such as an RN `Modal`.
export interface Spec extends TurboModule {
  // Drops touches passing through another app's overlay on every window of the app.
  filterObscuredTouchesInAllWindows(): void;
}

export default TurboModuleRegistry.get<Spec>('AdenaWindowProtection');
