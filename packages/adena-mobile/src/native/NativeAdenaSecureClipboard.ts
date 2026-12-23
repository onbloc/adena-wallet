import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

// Copies a secret marked as sensitive that expires at `expiresInMs`. iOS removes it itself. Android keeps an
// alarm and a persisted marker, and on 10+ clears it only once the app can read the clipboard again.
// Android hides it from clipboard previews (API 33+); iOS keeps it off Universal Clipboard.
export interface Spec extends TurboModule {
  setSensitiveString(value: string, expiresInMs: number): void;
  // Drops the pending expiry once JS has wiped or let go of the copy (no-op on iOS).
  cancelExpiry(): void;
}

export default TurboModuleRegistry.get<Spec>('AdenaSecureClipboard');
