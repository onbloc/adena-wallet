import React, { ReactElement, useEffect, useState } from 'react';
import { Keyboard, Platform, StyleSheet, View } from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';

import { DialogPanel } from '../components/molecules';
import { wasSecretExposed } from '../hooks/use-screenshot-warning';
import NativeAdenaScreenshot from '../native/NativeAdenaScreenshot';

// Warns after a screenshot of a secret in clear (iOS only; release Android blocks screenshots). It lives above the
// navigators, so it stays until acknowledged, whatever happens to the screen that showed the secret.
export const ScreenshotWarningHost = (): ReactElement | null => {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (Platform.OS !== 'ios') {
      return undefined;
    }

    const subscription = NativeAdenaScreenshot?.onScreenshot(() => {
      if (wasSecretExposed()) {
        // An open keyboard would cover the dialog and keep typing into the field behind it.
        Keyboard.dismiss();
        setVisible(true);
      }
    });

    return (): void => subscription?.remove();
  }, []);

  if (!visible) {
    return null;
  }

  const acknowledge = (): void => setVisible(false);

  // An iOS Modal is refused while a sheet or native modal screen is up; the overlay window sits above those.
  return (
    <FullWindowOverlay>
      <View style={StyleSheet.absoluteFill} accessibilityViewIsModal onAccessibilityEscape={acknowledge}>
        <DialogPanel
          title='Screenshot taken'
          description='Anyone with this screenshot can take your funds. Delete it from Photos, then from Recently Deleted.'
          confirmLabel='OK'
          hideCancel
          onConfirm={acknowledge}
          onCancel={acknowledge}
        />
      </View>
    </FullWindowOverlay>
  );
};
