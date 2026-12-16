import { CommonActions, useIsFocused } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useEffect, useRef, useState } from 'react';
import { Linking } from 'react-native';
import { useCameraDevice, useCameraPermission } from 'react-native-vision-camera';

import { Dialog } from '../../../components/molecules';
import { QrScannerPage, QrScannerStatus } from '../../../components/pages';
import { toErrorMessage } from '../../../core/error-message';
import { isDappRequestUrl, parseDappRequestUrl } from '../../../deeplink/dapp-protocol';
import { useContainer } from '../../../di/container-provider';
import { isWatchAccount } from '../../../domain/account';
import { HapticKind } from '../../../domain/haptics';
import { useCopyToClipboard } from '../../../hooks/use-copy-to-clipboard';
import { useHaptics } from '../../../hooks/use-haptics';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { scanQrFromPhotos } from '../../../infrastructure/media/qr-image-scanner';
import { MainStackParamList } from '../../../navigation/types';
import { isRelayPairingUrl } from '../../../relay/relay-protocol';
import { useDappRequestStore } from '../../../stores/dapp-request.store';
import { useToastStore } from '../../../stores/toast.store';
import { parseRecipientQr } from '../../../utils/recipient-qr';
import { ScannerCamera } from './qr-scanner-camera';

const isValidRequestUrl = (url: string): boolean => {
  try {
    parseDappRequestUrl(url);
    return true;
  }
  catch {
    return false;
  }
};

export const QrScannerScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'QrScanner'>): ReactElement => {
  const returnKey = route.params?.returnKey;
  const { chainRegistry, relayService } = useContainer();
  const { account, network } = useWalletSnapshot();
  const copy = useCopyToClipboard();
  const showToast = useToastStore(state => state.show);
  const playHaptic = useHaptics();
  const permission = useCameraPermission();
  const device = useCameraDevice('back');
  const focused = useIsFocused();
  const [declined, setDeclined] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState(false);
  // A view-only wallet cannot send, so a scanned address is only shown.
  const [viewOnlyAddress, setViewOnlyAddress] = useState<string>();
  const doneRef = useRef(false);
  // The live camera pauses while a photo is picked and decoded, so it cannot replace the photo's result.
  const [photoPending, setPhotoPending] = useState(false);
  const photoPendingRef = useRef(false);
  // Bumped when the user leaves, so a photo result that settles afterwards is dropped.
  const photoRequestRef = useRef(0);
  const latestPhotoRef = useRef(0);
  const { canRequestPermission, requestPermission } = permission;

  useEffect(() => {
    if (!canRequestPermission) {
      return;
    }

    requestPermission()
      .then(granted => setDeclined(!granted))
      .catch(() => setDeclined(true));
  }, [canRequestPermission, requestPermission]);

  // Leaving the screen (blur or unmount) invalidates a photo request still being decoded.
  useEffect(() => {
    if (!focused) {
      photoRequestRef.current += 1;
    }
  }, [focused]);

  useEffect(() => (): void => {
    photoRequestRef.current += 1;
  }, []);

  const normalizeAddress = (address: string): string | null => chainRegistry.forNetwork(network).normalizeAddress(address, network);

  const finish = (): void => {
    doneRef.current = true;
    setDone(true);
    playHaptic(HapticKind.SUCCESS);
  };

  // Codes keep arriving every frame; only the first valid one is used.
  const handlePayloads = (payloads: string[]): void => {
    if (doneRef.current || payloads.length === 0) {
      return;
    }

    // A web app's pairing QR: the connect request arrives over the relay after the scanner closes.
    const pairingUrl = returnKey ? undefined : payloads.map(payload => payload.trim()).find(isRelayPairingUrl);

    if (pairingUrl) {
      if (!relayService.isAvailable()) {
        setError('Connecting to web apps is not available yet.');
        return;
      }

      try {
        relayService.parsePairing(pairingUrl);
      }
      catch (pairingError) {
        setError(toErrorMessage(pairingError, 'This connection QR code is invalid.'));
        return;
      }

      finish();
      showToast('Connecting to the app…', 'info');
      relayService.pair(pairingUrl).then((request) => {
        if (!useDappRequestStore.getState().enqueue(request)) {
          showToast('Too many pending requests. Try again later.', 'error');
        }
      }, (pairingError) => {
        showToast(toErrorMessage(pairingError, 'Could not connect to the app.'), 'error');
      });
      navigation.goBack();
      return;
    }

    // Valid Adena request links join the OS deep link queue; a scan for a recipient (returnKey) only takes addresses.
    const requestUrls = returnKey ? [] : payloads.map(payload => payload.trim()).filter(isDappRequestUrl);
    const requestUrl = requestUrls.find(isValidRequestUrl);

    if (requestUrl) {
      finish();

      if (!useDappRequestStore.getState().enqueue(requestUrl)) {
        showToast('Too many pending requests. Try again later.', 'error');
      }

      navigation.goBack();
      return;
    }

    const result = payloads.map(payload => parseRecipientQr(payload, network, normalizeAddress)).find(Boolean);

    if (!result) {
      setError(requestUrls.length > 0 ? 'This Adena request is invalid or has expired.' : `Not a valid ${network.chainName} address`);
      return;
    }

    const { address } = result;

    finish();

    if (result.ignoredParams) {
      showToast('Only the address from this QR code was used.', 'info');
    }

    if (!returnKey && isWatchAccount(account)) {
      setViewOnlyAddress(address);
      return;
    }

    if (!returnKey) {
      navigation.replace('SendRecipient', { scannedAddress: address });
      return;
    }

    navigation.dispatch({ ...CommonActions.setParams({ scannedAddress: address }), source: returnKey });
    navigation.goBack();
  };

  const handleCodes = (payloads: string[]): void => {
    if (photoPendingRef.current) {
      return;
    }

    handlePayloads(payloads);
  };

  const handleFromPhotos = async (): Promise<void> => {
    if (photoPendingRef.current || doneRef.current) {
      return;
    }

    const request = ++photoRequestRef.current;
    const isCurrent = (): boolean => request === photoRequestRef.current;

    latestPhotoRef.current = request;
    photoPendingRef.current = true;
    setPhotoPending(true);
    setError(undefined);

    try {
      const payloads = await scanQrFromPhotos();

      if (!isCurrent() || payloads === null) {
        return;
      }

      if (payloads.length === 0) {
        setError('No QR code found in this photo');
        return;
      }

      handlePayloads(payloads);
    }
    catch (photoError) {
      if (isCurrent()) {
        setError(toErrorMessage(photoError));
      }
    }
    finally {
      // Cleared even when the result was dropped, unless a newer photo request is running.
      if (latestPhotoRef.current === request) {
        photoPendingRef.current = false;
        setPhotoPending(false);
      }
    }
  };

  // The receive sheet replaces the scanner, so it carries the return target for the way back.
  const handleShowMyQr = (): void => navigation.replace('Receive', returnKey ? { view: 'qr', returnKey } : { view: 'qr' });

  const handleCameraError = (): void => setError('The camera stopped unexpectedly.');

  const handleCopyScannedAddress = (): void => {
    if (viewOnlyAddress) {
      copy(viewOnlyAddress);
    }

    navigation.goBack();
  };

  const handleOpenSettings = (): void => {
    Linking.openSettings().catch(() => undefined);
  };

  const denied = permission.status === 'denied' || permission.status === 'restricted' || declined;
  const status: QrScannerStatus = permission.hasPermission ? (device ? 'scanning' : 'no-device') : denied ? 'denied' : 'requesting';

  return (
    <>
      <QrScannerPage
        status={status}
        camera={device && permission.hasPermission
          ? <ScannerCamera device={device} isActive={focused && !done && !photoPending} onCodes={handleCodes} onError={handleCameraError} />
          : undefined}
        hint={`${network.chainName} wallet address`}
        error={error}
        onOpenSettings={handleOpenSettings}
        onFromPhotos={handleFromPhotos}
        onShowMyQr={handleShowMyQr}
        onClose={navigation.goBack}
      />
      <Dialog
        visible={viewOnlyAddress !== undefined}
        title='Scanned address'
        description={viewOnlyAddress}
        confirmLabel='Copy address'
        cancelLabel='Close'
        onConfirm={handleCopyScannedAddress}
        onCancel={navigation.goBack}
      />
    </>
  );
};
