import React, { ReactElement, useRef, useState } from 'react';
import { Pressable, PressableStateCallbackType, ScrollView, StyleProp, TextInput, TextInputInstance, View, ViewStyle } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Button, Icon, IconButton, Text } from '../../atoms';
import { BottomSheet, InlineAlert, TextField } from '../../molecules';
import { useStyles } from './swap.styles';

export interface SwapSettingsSheetProps {
  visible: boolean;
  autoSlippage: boolean;
  // e.g. "0.5%", the slippage Auto uses.
  autoSlippageLabel: string;
  // Current draft values for the rows, e.g. "0.50%" and "10 minutes".
  slippageValueLabel: string;
  deadlineValueLabel: string;
  slippageText: string;
  deadlineText: string;
  slippageError?: string;
  slippageWarning?: string;
  deadlineError?: string;
  slippageValid: boolean;
  deadlineValid: boolean;
  // e.g. "Receive at least 4.1 GNS" for the current quote at the draft slippage.
  receiveAtLeastLabel?: string;
  // Valid and different from the saved settings.
  canSave: boolean;
  onSelectAuto: () => void;
  onSelectCustom: () => void;
  onChangeSlippage: (value: string) => void;
  onChangeDeadline: (value: string) => void;
  onSave: () => void;
  onClose: () => void;
  // View each open starts on; the rows by default.
  initialView?: SwapSettingsView;
}

export type SwapSettingsView = 'main' | 'slippage' | 'deadline';

const TITLES: Record<SwapSettingsView, string> = { main: 'Swap settings', slippage: 'Slippage Settings', deadline: 'Swap deadline' };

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
  badge?: string;
  onPress: () => void;
  testID?: string;
}

// Label left; optional accent badge, value and chevron right.
const SettingRow = ({ label, value, badge, onPress, testID }: SettingRowProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.settingRow, pressed && styles.settingRowPressed];

  return (
    <Pressable accessibilityRole='button' accessibilityLabel={`${label}, ${badge ? `${badge} ` : ''}${value}`} onPress={onPress} style={stylePressable} testID={testID}>
      <Text variant='row' style={styles.settingLabel}>{label}</Text>
      {badge && (
        <View style={styles.autoBadge} testID='swap-settings-auto-badge'>
          <Text variant='tab' style={styles.autoBadgeText}>{badge}</Text>
        </View>
      )}
      <Text variant='body' color='secondary' tabular>{value}</Text>
      <Icon name='chevronRight' size={18} color={colors.icon.secondary} />
    </Pressable>
  );
};

// Two rows open second-level editors inside the same sheet; Save persists both.
export const SwapSettingsSheet = (props: SwapSettingsSheetProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const [view, setView] = useState<SwapSettingsView>(props.initialView ?? 'main');
  const slippageRef = useRef<TextInputInstance>(null);
  const deadlineRef = useRef<TextInputInstance>(null);

  const [wasVisible, setWasVisible] = useState(props.visible);

  // Every open starts on the rows (adjusted during render, not in an effect).
  if (props.visible !== wasVisible) {
    setWasVisible(props.visible);

    if (props.visible) {
      setView(props.initialView ?? 'main');
    }
  }

  const back = (): void => setView('main');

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
    const current = props.autoSlippage ? autoValue : parsePercentLabel(props.slippageText || props.autoSlippageLabel);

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
            <View>
              <SettingRow
                label='Max slippage'
                badge={props.autoSlippage ? 'Auto' : undefined}
                value={props.slippageValueLabel}
                onPress={() => setView('slippage')}
                testID='swap-settings-slippage-row'
              />
              <SettingRow label='Swap deadline' value={props.deadlineValueLabel} onPress={() => setView('deadline')} testID='swap-settings-deadline-row' />
            </View>
            <Button
              label='Save'
              tone={props.canSave ? 'primary' : 'secondary'}
              disabled={!props.canSave}
              onPress={props.onSave}
              testID='swap-settings-save'
            />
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
                  placeholder={autoValue.toFixed(2)}
                  placeholderTextColor={colors.text.disabled}
                  keyboardType='decimal-pad'
                  returnKeyType='done'
                  submitBehavior='blurAndSubmit'
                  onSubmitEditing={props.slippageValid ? back : undefined}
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
            <Button label='Close' tone='secondary' disabled={!props.slippageValid} onPress={back} testID='swap-settings-done' />
          </>
        )}
        {view === 'deadline' && (
          <>
            <Text variant='meta' color='secondary'>Your swap reverts if it is pending for longer than this.</Text>
            <TextField
              ref={deadlineRef}
              label='Minutes'
              value={props.deadlineText}
              onChangeText={props.onChangeDeadline}
              placeholder='10'
              keyboardType='number-pad'
              returnKeyType='done'
              submitBehavior='blurAndSubmit'
              onSubmitEditing={props.deadlineValid ? back : undefined}
              error={props.deadlineError}
              testID='swap-settings-deadline'
            />
            <Button label='Done' disabled={!props.deadlineValid} onPress={back} testID='swap-settings-done' />
          </>
        )}
      </ScrollView>
    </BottomSheet>
  );
};
