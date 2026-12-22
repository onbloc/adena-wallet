import type { CodegenTypes, TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

// iOS only: Android release builds block screenshots with FLAG_SECURE.
export interface Spec extends TurboModule {
  // A screenshot was just taken while the app was in front.
  readonly onScreenshot: CodegenTypes.EventEmitter<void>;
}

export default TurboModuleRegistry.get<Spec>('AdenaScreenshot');
