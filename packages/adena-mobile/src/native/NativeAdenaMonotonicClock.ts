import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

// A clock the user cannot set. Both reads are synchronous.
export interface Spec extends TurboModule {
  // Time since boot, deep sleep included.
  elapsedRealtimeMs(): number;
  // Changes on every reboot; '' when the platform does not tell.
  bootId(): string;
}

export default TurboModuleRegistry.get<Spec>('AdenaMonotonicClock');
