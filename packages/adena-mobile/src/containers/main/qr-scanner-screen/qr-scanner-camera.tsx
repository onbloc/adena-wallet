import React, { ReactElement, useCallback } from 'react';
import { StyleSheet } from 'react-native';
import { Camera, isScannedCode, ScannedObject, ScannedObjectType, useObjectOutput } from 'react-native-vision-camera';

import { ScannerCameraProps } from './qr-scanner-camera.types';

// Module constant: the object output is recreated whenever this array identity changes.
const QR_TYPES: ScannedObjectType[] = ['qr'];

// iOS: the system's AVCaptureMetadataOutput reads QR codes, so no MLKit (which has no arm64 simulator build).
export const ScannerCamera = ({ device, isActive, onCodes, onError }: ScannerCameraProps): ReactElement => {
  const handleObjects = useCallback((objects: ScannedObject[]): void => {
    onCodes(objects.filter(isScannedCode).map(code => code.value).filter((value): value is string => Boolean(value)));
  }, [onCodes]);
  const output = useObjectOutput({ types: QR_TYPES, onObjectsScanned: handleObjects });

  return <Camera style={StyleSheet.absoluteFill} device={device} isActive={isActive} outputs={[output]} onError={onError} />;
};
