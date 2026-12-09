import React, { ReactElement, ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, IconButton, Spinner, Text } from '../../atoms';
import { EmptyState, InlineAlert, PopoverMenu, PopoverMenuItem, Screen, TopBar } from '../../molecules';
import { styles, useStyles } from './qr-scanner.styles';

export type QrScannerStatus = 'requesting' | 'scanning' | 'denied' | 'no-device';

export interface QrScannerPageProps {
  status: QrScannerStatus;
  // Camera preview rendered by the container; pages stay free of native modules.
  camera?: ReactNode;
  // Short label inside the viewfinder naming what can be scanned.
  hint: string;
  error?: string;
  onOpenSettings: () => void;
  // Decodes a QR code from a saved photo instead of the camera.
  onFromPhotos?: () => void;
  onShowMyQr?: () => void;
  onClose: () => void;
}

const CORNERS = [
  { key: 'top-left', style: styles.topLeft },
  { key: 'top-right', style: styles.topRight },
  { key: 'bottom-left', style: styles.bottomLeft },
  { key: 'bottom-right', style: styles.bottomRight },
];

export const QrScannerPage = ({ status, camera, hint, error, onOpenSettings, onFromPhotos, onShowMyQr, onClose }: QrScannerPageProps): ReactElement => {
  const themed = useStyles();

  // Fire and forget: the container's promise must not leak through the press handler.
  const handleFromPhotos = (): void => {
    onFromPhotos?.();
  };

  // The design has no back arrow; Close lives in the menu next to Android back and the iOS swipe.
  const menuItems: PopoverMenuItem[] = [
    ...(onFromPhotos ? [{ key: 'photos', label: 'Choose from photos', icon: 'image' as const, onPress: handleFromPhotos, testID: 'qr-scanner-photos' }] : []),
    { key: 'close', label: 'Close', icon: 'close', onPress: onClose, testID: 'qr-scanner-close' },
  ];

  return (
    <Screen
      testID='qr-scanner-screen'
      header={<TopBar trailing={<PopoverMenu items={menuItems} testID='qr-scanner-menu' />} />}
      footer={onShowMyQr && <Button label='Show my QR code' tone='secondary' onPress={onShowMyQr} />}
    >
      <Text variant='title' align='center' accessibilityRole='header'>Scan a QR code</Text>
      {status === 'denied' && (
        <EmptyState
          title='Camera access needed'
          description='Allow camera access in Settings to scan a wallet address QR code.'
          actionLabel='Open settings'
          onAction={onOpenSettings}
        />
      )}
      {status === 'no-device' && <EmptyState title='No camera available' description='This device has no camera that can scan QR codes.' />}
      {(status === 'scanning' || status === 'requesting') && (
        <View style={themed.card}>
          <View style={styles.viewport} testID='qr-scanner'>
            {status === 'scanning' && <View style={StyleSheet.absoluteFill}>{camera}</View>}
            <View style={styles.frame}>
              {CORNERS.map(corner => <View key={corner.key} style={[styles.corner, corner.style]} />)}
              {status === 'requesting'
                ? <View style={styles.spinner}><Spinner tone='inverse' /></View>
                : <View style={styles.scanLine} />}
            </View>
            <Text variant='meta' align='center' style={styles.hint}>{hint}</Text>
          </View>
        </View>
      )}
      {onFromPhotos && (
        <View style={styles.photos}>
          <IconButton icon='image' accessibilityLabel='From photos' onPress={handleFromPhotos} testID='qr-from-photos' />
        </View>
      )}
      {error && <InlineAlert tone='error' title={error} />}
    </Screen>
  );
};
