import React, { ReactElement, RefObject, useEffect, useState } from 'react';
import { Keyboard, LayoutAnimation, ScrollView, TextInputInstance, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { spacing } from '../../../theme';
import { Button, Text } from '../../atoms';
import { TextField } from '../../molecules';
import { DappCallbackWarning, DappRequestActions, DappRequestBody, DappRequestBodyProps, DappRequestTitle } from '../dapp-request';
import { useStyles } from './inject-sheet.styles';

export const SheetAuthMode = {
  BIOMETRIC: 'biometric',
  PASSWORD: 'password',
} as const;

export type SheetAuthMode = (typeof SheetAuthMode)[keyof typeof SheetAuthMode];

export interface InjectSheetAuthView {
  mode: SheetAuthMode;
  biometricLabel?: string;
  password: string;
  onChangePassword: (value: string) => void;
  // Switches between biometrics and the password (offered when biometrics are enabled).
  onUsePassword?: () => void;
  onUseBiometrics?: () => void;
  // Why biometrics fell back to the password, shown on the field.
  passwordError?: string;
  passwordRef?: RefObject<TextInputInstance | null>;
}

export interface InjectSheetPageProps extends DappRequestBodyProps {
  title: string;
  // Blocking state (invalid link, no wallet): only a close action is offered.
  unavailable?: { title: string; description: string };
  auth?: InjectSheetAuthView;
  approveLabel: string;
  approving: boolean;
  canApprove: boolean;
  onApprove: () => void;
  onReject: () => void;
}

// The activity is edge-to-edge, so adjustResize does not shrink it; the sheet pads itself above the IME.
const useKeyboardHeight = (): number => {
  const [height, setHeight] = useState(0);

  useEffect(() => {
    const update = (next: number): void => {
      LayoutAnimation.configureNext(LayoutAnimation.create(250, LayoutAnimation.Types.easeInEaseOut, LayoutAnimation.Properties.opacity));
      setHeight(next);
    };
    const subscriptions = [
      Keyboard.addListener('keyboardDidShow', event => update(event.endCoordinates.height)),
      Keyboard.addListener('keyboardDidHide', () => update(0)),
    ];

    return (): void => subscriptions.forEach(subscription => subscription.remove());
  }, []);

  return height;
};

// Bottom sheet drawn by the translucent Android activity on top of the calling dApp.
export const InjectSheetPage = ({ title, unavailable, auth, approveLabel, approving, canApprove, onApprove, onReject, ...body }: InjectSheetPageProps): ReactElement => {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();
  const bottomPadding = keyboardHeight > 0 ? keyboardHeight + insets.bottom + spacing.space16 : Math.max(insets.bottom, spacing.space24);

  // Return approves like the button, only when approval is possible.
  const handleSubmitPassword = (): void => {
    if (canApprove && !approving) {
      onApprove();
    }
  };

  return (
    <View style={styles.root}>
      <View style={styles.scrim} />
      <View style={[styles.sheet, { paddingBottom: bottomPadding }]} accessibilityViewIsModal>
        <View style={styles.handle} />
        {unavailable ? <Text variant='title'>{unavailable.title}</Text> : <DappRequestTitle title={title} />}
        {unavailable
          ? (
              <>
                <Text variant='body' color='secondary'>{unavailable.description}</Text>
                <Button label='Close' tone='secondary' onPress={onReject} />
              </>
            )
          : (
              <>
                <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent} keyboardShouldPersistTaps='handled'>
                  <DappRequestBody {...body} loadingHeight={96} />
                </ScrollView>
                {/* The warning and auth stay beside the actions, never below the fold (also above the keyboard). */}
                <DappCallbackWarning warning={body.callbackWarning} />
                {auth && (
                  <View style={styles.auth}>
                    {auth.mode === SheetAuthMode.PASSWORD && (
                      <TextField
                        ref={auth.passwordRef}
                        label='Wallet password'
                        value={auth.password}
                        onChangeText={auth.onChangePassword}
                        placeholder='Password'
                        secure
                        returnKeyType='go'
                        submitBehavior='submit'
                        onSubmitEditing={handleSubmitPassword}
                        error={auth.passwordError}
                        testID='inject-sheet-password'
                      />
                    )}
                    {auth?.mode === SheetAuthMode.BIOMETRIC && auth.biometricLabel && (
                      <Text variant='meta' color='secondary' testID='inject-sheet-auth-hint'>{`You will confirm with ${auth.biometricLabel}.`}</Text>
                    )}
                    {auth?.mode === SheetAuthMode.BIOMETRIC && auth.onUsePassword && (
                      <Button label='Use password' tone='tertiary' size='compact' onPress={auth.onUsePassword} testID='inject-sheet-use-password' />
                    )}
                    {auth?.mode === SheetAuthMode.PASSWORD && auth.onUseBiometrics && (
                      <Button
                        label={`Use ${auth.biometricLabel ?? 'biometrics'}`}
                        tone='tertiary'
                        size='compact'
                        onPress={auth.onUseBiometrics}
                        testID='inject-sheet-use-biometrics'
                      />
                    )}
                  </View>
                )}
                <DappRequestActions
                  risk={body.risk}
                  approveLabel={approveLabel}
                  // The auth method stays out of the label so it never truncates; the hint and icon show it.
                  approveIcon={auth?.mode === SheetAuthMode.BIOMETRIC ? 'fingerprint' : undefined}
                  approving={approving}
                  canApprove={canApprove}
                  onApprove={onApprove}
                  onReject={onReject}
                  approveTestID='inject-sheet-approve'
                  rejectTestID='inject-sheet-reject'
                />
              </>
            )}
      </View>
    </View>
  );
};
