import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

// iOS only: reads QR codes in a photo with Vision (Core Image as a fallback). Android uses MLKit instead.
export interface Spec extends TurboModule {
  // Payloads of the QR codes in the image at `uri` (a file URL); empty when there is none.
  scanQrCodes(uri: string): Promise<string[]>;
}

export default TurboModuleRegistry.get<Spec>('AdenaQrImageScanner');
