import React, { ReactElement, useRef, useState } from 'react';
import { Pressable, PressableStateCallbackType, ScrollView, StyleProp, TextInput, TextInputInstance, View, ViewStyle } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Button, IconButton, Text } from '../../atoms';
import { BottomSheet, InlineAlert } from '../../molecules';
import { useStyles } from './swap.styles';

export interface SwapSettingsSheetProps {
  visible: boolean;
  autoSlippage: boolean;
  // e.g. "0.5%", the slippage Auto uses.
  autoSlippageLabel: string;
  // The value in effect for the row, e.g. "Auto · 0.5%" or "1%".
  slippageValueLabel: string;
  slippageText: string;
  // Shown in the emptied field: the value that stays in effect, e.g. "1.00".
  slippagePlaceholder?: string;
  slippageError?: string;
  slippageWarning?: string;
  // e.g. "Receive at least 4.1 GNS" for the current quote at the shown slippage.
  receiveAtLeastLabel?: string;
  // There is no Save: the edited value is stored when the editor is left (back, blur or close).
  onSelectAuto: () => void;
  onSelectCustom: () => void;
  onChangeSlippage: (value: string) => void;
  onCommitSlippage: () => void;
  onClose: () => void;
  // View each open starts on; the rows by default.
  initialView?: SwapSettingsView;
}

export type SwapSettingsView = 'main' | 'slippage';

const TITLES: Record<SwapSettingsView, string> = { main: 'Swap settings', slippage: 'Slippage Settings' };

const SLIPPAGE_STEP = 0.1;
const SLIPPAGE_MIN = 0.1;
const SLIPPAGE_MAX = 50;

// The value -/+ start from: the draft custom value, or Auto's.
const steppedSlippage = (current: number, direction: 1 | -1): string => {
  const next = Math.min(SLIPPAGE_MAX, Math.max(SLIPPAGE_MIN, Math.round((current + direction * SLIPPAGE_STEP) * 100) / 100));

  return String(next);
};

const parsePercentLabel = (label: string): number => Number(label.replace(/%/g, '').replace(',', '.')) || 0;

interface SettingRowProps {
  label: string;
  value: string;
  onPress: () => void;
  testID?: string;
}

// Bold label left, the saved value right, over a hairline.
const SettingRow = ({ label, value, onPress, testID }: SettingRowProps): ReactElement => {
  const styles = useStyles();
  const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.settingRow, pressed && styles.settingRowPressed];

  return (
    <Pressable accessibilityRole='button' accessibilityLabel={`${label}, ${value}`} onPress={onPress} style={stylePressable} testID={testID}>
      <Text variant='row' style={styles.settingLabel}>{label}</Text>
      <Text variant='meta' color='secondary' tabular>{value}</Text>
    </Pressable>
  );
};

// The slippage row opens its editor inside the same sheet; the value is stored when the editor is left.
export const SwapSettingsSheet = (props: SwapSettingsSheetProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const [view, setView] = useState<SwapSettingsView>(props.initialView ?? 'main');
  const slippageRef = useRef<TextInputInstance>(null);

  const [wasVisible, setWasVisible] = useState(props.visible);

  // Every open starts on the rows (adjusted during render, not in an effect).
  if (props.visible !== wasVisible) {
    setWasVisible(props.visible);

    if (props.visible) {
      setView(props.initialView ?? 'main');
    }
  }

  const back = (): void => {
    props.onCommitSlippage();
    setView('main');
  };

  const autoValue = parsePercentLabel(props.autoSlippageLabel);
  const slippageShown = props.autoSlippage ? autoValue.toFixed(2) : props.slippageText;

  // Typing over Auto switches to a custom value.
  const changeSlippage = (value: string): void => {
    if (props.autoSlippage) {
      props.onSelectCustom();
    }

    props.onChangeSlippage(value);
  };

  const step = (direction: 1 | -1): void => {
    const current = props.autoSlippage ? autoValue : parsePercentLabel(props.slippageText || props.slippagePlaceholder || props.autoSlippageLabel);

    changeSlippage(steppedSlippage(current, direction));
  };

  return (
    // Editors replace the sheet title with their own "← Title" row; a blank line keeps the title row's height.
    <BottomSheet visible={props.visible} title={view === 'main' ? TITLES.main : ' '} hideClose onClose={props.onClose}>
      {view !== 'main' && (
        <View style={styles.settingsHeader}>
          <IconButton icon='arrowLeft' accessibilityLabel='Back' onPress={back} testID='swap-settings-back' />
          <Text variant='title' accessibilityRole='header' numberOfLines={1} adjustsFontSizeToFit style={styles.settingsHeaderTitle}>{TITLES[view]}</Text>
        </View>
      )}
      <ScrollView keyboardShouldPersistTaps='handled' keyboardDismissMode='interactive' contentContainerStyle={styles.settingsContent}>
        {view === 'main' && (
          <>
            <SettingRow
              label='Max slippage'
              value={props.slippageValueLabel}
              onPress={() => setView('slippage')}
              testID='swap-settings-slippage-row'
            />
            {props.slippageWarning && <InlineAlert tone='warning' title={props.slippageWarning} />}
            <Button label='Close' tone='secondary' onPress={props.onClose} testID='swap-settings-close' />
          </>
        )}
        {view === 'slippage' && (
          <>
            <View style={styles.stepper}>
              <IconButton icon='minusCircle' accessibilityLabel='Decrease slippage' onPress={() => step(-1)} testID='swap-settings-slippage-decrease' />
              <Pressable
                accessibilityRole='button'
                accessibilityLabel='Auto slippage'
                accessibilityState={{ selected: props.autoSlippage }}
                onPress={props.onSelectAuto}
                style={({ pressed }) => [styles.autoToggle, pressed && styles.autoTogglePressed]}
                testID='swap-settings-auto'
              >
                <Text variant='body' color={props.autoSlippage ? 'primary' : 'secondary'}>Auto</Text>
              </Pressable>
              <View style={styles.stepperValue}>
                <TextInput
                  ref={slippageRef}
                  accessibilityLabel='Slippage (%)'
                  value={slippageShown}
                  onChangeText={changeSlippage}
                  onFocus={props.autoSlippage ? props.onSelectCustom : undefined}
                  placeholder={props.slippagePlaceholder ?? autoValue.toFixed(2)}
                  placeholderTextColor={colors.text.disabled}
                  keyboardType='decimal-pad'
                  returnKeyType='done'
                  submitBehavior='blurAndSubmit'
                  onBlur={props.onCommitSlippage}
                  onSubmitEditing={back}
                  style={[styles.stepperInput, slippageShown.length > 4 && styles.stepperInputLong]}
                  testID='swap-settings-slippage'
                />
                <Text variant='body' color='secondary'>%</Text>
              </View>
              <IconButton icon='plusCircle' accessibilityLabel='Increase slippage' onPress={() => step(1)} testID='swap-settings-slippage-increase' />
            </View>
            {props.slippageError
              ? <Text variant='meta' color='error'>{props.slippageError}</Text>
              : <Text variant='body' color='secondary'>{props.receiveAtLeastLabel ?? 'Your swap reverts if the price moves against you by more than this.'}</Text>}
            {props.slippageWarning && !props.slippageError && <InlineAlert tone='warning' title={props.slippageWarning} />}
            <Button label='Close' tone='secondary' onPress={props.onClose} testID='swap-settings-close' />
          </>
        )}
      </ScrollView>
    </BottomSheet>
  );
};
