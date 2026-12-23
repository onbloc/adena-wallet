import React, { ReactElement, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';

import { FEATURES } from '../../../config/features';
import { useAppTheme } from '../../../hooks/use-app-theme';
import { useThemeColors } from '../../../theme';
import { Button, Text } from '../../atoms';
import { PageHeading, Screen, TopBar } from '../../molecules';
import { useStyles } from './add-watch-account.styles';

export interface AddWatchAccountPageProps {
  value: string;
  onChangeValue: (value: string) => void;
  onPaste: () => void;
  // Inline validation or lookup error, e.g. "This wallet is already added".
  error?: string;
  // Input is a well-formed address or a registered username: full-width field with a success border, no Paste.
  valid?: boolean;
  submitting?: boolean;
  onSubmit: () => void;
  onBack: () => void;
}

export const AddWatchAccountPage = ({ value, onChangeValue, onPaste, error, valid = false, submitting = false, onSubmit, onBack }: AddWatchAccountPageProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const { scheme } = useAppTheme();
  const [focused, setFocused] = useState(false);
  const canSubmit = Boolean(value.trim()) && !submitting;
  const success = valid && !error;
  const borderColor = error ? colors.status.error : success ? colors.status.success : focused ? colors.border.focus : colors.border.input;

  const handleSubmitEditing = (): void => {
    if (canSubmit) {
      onSubmit();
    }
  };

  return (
    <Screen
      header={<TopBar onBack={onBack} />}
      footer={<Button label='Continue' disabled={!value.trim()} loading={submitting} loadingLabel='Checking…' onPress={onSubmit} testID='watch-submit' />}
    >
      <PageHeading title='Enter a wallet address' />
      <View style={styles.fieldRow}>
        <View style={[styles.field, { borderColor, borderWidth: focused || error || success ? 1.5 : 1 }]}>
          <TextInput
            accessibilityLabel='Address or username'
            value={value}
            onChangeText={onChangeValue}
            placeholder='Address or username'
            placeholderTextColor={colors.text.secondary}
            autoCapitalize='none'
            autoComplete='off'
            autoCorrect={false}
            spellCheck={false}
            textContentType='none'
            importantForAutofill='no'
            returnKeyType='done'
            submitBehavior='blurAndSubmit'
            onSubmitEditing={handleSubmitEditing}
            keyboardAppearance={scheme}
            selectionColor={colors.text.primary}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            style={[styles.input, { color: colors.text.primary }]}
            testID='watch-input'
          />
        </View>
        {/* Plain text link 12pt under the field. */}
        {!success && (
          <Pressable accessibilityRole='button' accessibilityLabel='Paste' onPress={onPaste} hitSlop={12} style={styles.paste} testID='watch-paste'>
            <Text variant='meta'>Paste</Text>
          </Pressable>
        )}
      </View>
      {error && <Text variant='meta' color='error' testID='watch-error'>{error}</Text>}
      <View style={styles.info}>
        <Text variant='meta' color='secondary' style={styles.infoText}>
          {`Adding a view-only wallet allows you to try the app or track a wallet. You will not be able to ${FEATURES.swap ? 'swap or send' : 'send'} funds.`}
        </Text>
      </View>
    </Screen>
  );
};
