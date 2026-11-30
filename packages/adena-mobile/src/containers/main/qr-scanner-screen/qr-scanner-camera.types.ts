import { CameraDevice } from 'react-native-vision-camera';

export interface ScannerCameraProps {
  device: CameraDevice;
  isActive: boolean;
  // Decoded QR payloads; called for every frame that has any.
  onCodes: (payloads: string[]) => void;
  onError: (error: Error) => void;
}
