import { launchImageLibrary } from 'react-native-image-picker';

import { AppError, AppErrorCode } from '../../core/errors';
import NativeAdenaQrImageScanner from '../../native/NativeAdenaQrImageScanner';

// Lets the user pick a photo and returns the QR payloads found in it; null when canceled.
// iOS reads the photo with the system's Vision framework (qr-image-scanner.android.ts uses MLKit).
export const scanQrFromPhotos = async (): Promise<string[] | null> => {
  const response = await launchImageLibrary({ mediaType: 'photo', selectionLimit: 1 });

  if (response.didCancel) {
    return null;
  }

  const uri = response.assets?.[0]?.uri;

  if (response.errorCode || !uri) {
    throw new AppError(AppErrorCode.INVALID_REQUEST, response.errorMessage ?? 'Could not load this photo');
  }

  if (!NativeAdenaQrImageScanner) {
    throw new AppError(AppErrorCode.INVALID_REQUEST, 'Reading QR codes from photos is not available');
  }

  return (await NativeAdenaQrImageScanner.scanQrCodes(uri)).filter(Boolean);
};
