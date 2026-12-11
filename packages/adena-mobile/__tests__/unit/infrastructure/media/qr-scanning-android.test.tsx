import { act, render } from '@testing-library/react-native';
import React from 'react';
import { launchImageLibrary } from 'react-native-image-picker';
import { loadImage } from 'react-native-nitro-image';
import { CameraDevice } from 'react-native-vision-camera';
import { createBarcodeScanner, useBarcodeScannerOutput } from 'react-native-vision-camera-barcode-scanner';

import { ScannerCamera } from '../../../../src/containers/main/qr-scanner-screen/qr-scanner-camera.android';
import { scanQrFromPhotos } from '../../../../src/infrastructure/media/qr-image-scanner.android';

// Android keeps MLKit; jest resolves the iOS files by default, so these import the .android ones directly.
describe('Android QR scanning', () => {
  it('scans QR codes from the camera with MLKit', async () => {
    const onCodes = jest.fn();

    await render(<ScannerCamera device={{ id: 'back' } as CameraDevice} isActive onCodes={onCodes} onError={jest.fn()} />);
    const options = (useBarcodeScannerOutput as jest.Mock).mock.calls.at(-1)?.[0];

    expect(options).toMatchObject({ barcodeFormats: ['qr-code'] });
    await act(async () => options.onBarcodeScanned([{ rawValue: 'a' }, { displayValue: 'b' }, {}]));
    expect(onCodes).toHaveBeenCalledWith(['a', 'b']);
  });

  it('reads QR codes from a photo with MLKit and releases the image', async () => {
    const dispose = jest.fn();

    (launchImageLibrary as jest.Mock).mockResolvedValue({ assets: [{ uri: 'file:///tmp/qr.png' }] });
    (loadImage as jest.Mock).mockResolvedValue({ dispose });
    (createBarcodeScanner as jest.Mock).mockReturnValue({ scanCodesInImageAsync: jest.fn(async () => [{ rawValue: 'g1x' }]), dispose: jest.fn() });

    await expect(scanQrFromPhotos()).resolves.toEqual(['g1x']);
    expect(loadImage).toHaveBeenCalledWith({ filePath: 'file:///tmp/qr.png' });
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});
