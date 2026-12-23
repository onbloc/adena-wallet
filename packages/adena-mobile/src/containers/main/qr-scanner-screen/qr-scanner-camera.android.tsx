import React, { ReactElement, useCallback } from 'react';
import { StyleSheet } from 'react-native';
import { Camera } from 'react-native-vision-camera';
import { Barcode, TargetBarcodeFormat, useBarcodeScannerOutput } from 'react-native-vision-camera-barcode-scanner';

import { ScannerCameraProps } from './qr-scanner-camera.types';

// Module constant: the scanner output is recreated whenever this array identity changes.
const QR_FORMATS: TargetBarcodeFormat[] = ['qr-code'];

// Android: MLKit, as VisionCamera's object output is iOS-only.
export const ScannerCamera = ({ device, isActive, onCodes, onError }: ScannerCameraProps): ReactElement => {
  const handleBarcodes = useCallback((barcodes: Barcode[]): void => {
    onCodes(barcodes.map(barcode => barcode.rawValue ?? barcode.displayValue).filter((value): value is string => Boolean(value)));
  }, [onCodes]);
  const output = useBarcodeScannerOutput({ barcodeFormats: QR_FORMATS, onBarcodeScanned: handleBarcodes, onError });

  // TextureView preview so the rounded viewfinder also clips it.
  return <Camera style={StyleSheet.absoluteFill} device={device} isActive={isActive} outputs={[output]} onError={onError} implementationMode='compatible' />;
};
