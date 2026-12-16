import React, { ReactElement } from 'react';
import { Pressable, View } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Icon, Switch, Text } from '../../atoms';
import { BottomSheet, SheetTitleVariant } from '../../molecules';
import { styles, useSheetStyles } from './settings.styles';

export interface SettingsOptionView {
  value: string;
  title: string;
  description?: string;
  // Right-aligned before the check, e.g. a currency code.
  code?: string;
}

export interface OptionSheetProps {
  visible: boolean;
  title: string;
  options: SettingsOptionView[];
  selected: string;
  onSelect: (value: string) => void;
  onClose: () => void;
  // radio: a radio before the title and the description under it. list: rows with a divider, code and trailing check.
  variant?: 'radio' | 'list';
}

const accessibilityLabelOf = (option: SettingsOptionView): string => [option.title, option.code, option.description].filter(Boolean).join(', ');

// Single-choice sheet.
export const OptionSheet = ({ visible, title, options, selected, onSelect, onClose, variant = 'list' }: OptionSheetProps): ReactElement => {
  const sheetStyles = useSheetStyles();
  const colors = useThemeColors();

  return (
    <BottomSheet visible={visible} title={title} onClose={onClose}>
      <View accessibilityRole='radiogroup' style={variant === 'radio' ? sheetStyles.radioOptions : undefined}>
        {options.map((option, index) => {
          const isSelected = option.value === selected;
          const handlePress = (): void => onSelect(option.value);

          if (variant === 'radio') {
            return (
              <Pressable
                key={option.value}
                accessibilityRole='radio'
                accessibilityLabel={accessibilityLabelOf(option)}
                accessibilityState={{ selected: isSelected }}
                onPress={handlePress}
                style={sheetStyles.radioOption}
                testID={`option-${option.value}`}
              >
                <View style={sheetStyles.radioRow}>
                  <View style={[sheetStyles.radioOuter, { borderColor: isSelected ? colors.action.primary : colors.border.input }]}>
                    {isSelected && <View style={[sheetStyles.radioInner, { backgroundColor: colors.action.primary }]} />}
                  </View>
                  <Text variant='body'>{option.title}</Text>
                </View>
                {option.description && <Text variant='meta' color='secondary'>{option.description}</Text>}
              </Pressable>
            );
          }

          return (
            <Pressable
              key={option.value}
              accessibilityRole='radio'
              accessibilityLabel={accessibilityLabelOf(option)}
              accessibilityState={{ selected: isSelected }}
              onPress={handlePress}
              style={[sheetStyles.listOption, index > 0 && sheetStyles.listDivider]}
              testID={`option-${option.value}`}
            >
              <View style={styles.optionTexts}>
                <Text variant='row' numberOfLines={1}>{option.title}</Text>
                {option.description && <Text variant='meta' color='secondary'>{option.description}</Text>}
              </View>
              {option.code && <Text variant='meta' color='secondary'>{option.code}</Text>}
              {isSelected && <Icon name='check' size={20} />}
            </Pressable>
          );
        })}
      </View>
    </BottomSheet>
  );
};

export interface ToggleOptionView {
  key: string;
  title: string;
  description: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}

export interface ToggleSheetProps {
  visible: boolean;
  title: string;
  toggles: ToggleOptionView[];
  onClose: () => void;
  // Switch before the title with the description under both, instead of a trailing switch.
  leadingSwitch?: boolean;
  titleVariant?: SheetTitleVariant;
}

export const ToggleSheet = ({ visible, title, titleVariant, toggles, onClose, leadingSwitch = false }: ToggleSheetProps): ReactElement => {
  const sheetStyles = useSheetStyles();

  return (
    <BottomSheet visible={visible} title={title} titleVariant={titleVariant} onClose={onClose}>
      <View style={leadingSwitch ? undefined : styles.options}>
        {toggles.map(toggle => (leadingSwitch
          ? (
              <View key={toggle.key} style={sheetStyles.leadingToggle}>
                <View style={sheetStyles.switchRow}>
                  <View style={sheetStyles.switchTarget}>
                    <Switch
                      value={toggle.value}
                      onValueChange={toggle.onChange}
                      disabled={toggle.disabled}
                      accessibilityLabel={toggle.title}
                    />
                  </View>
                  <Text variant='body'>{toggle.title}</Text>
                </View>
                <Text variant='meta' color='secondary'>{toggle.description}</Text>
              </View>
            )
          : (
              <View key={toggle.key} style={styles.option}>
                <View style={styles.optionTexts}>
                  <Text variant='row'>{toggle.title}</Text>
                  <Text variant='meta' color='secondary'>{toggle.description}</Text>
                </View>
                <Switch value={toggle.value} onValueChange={toggle.onChange} disabled={toggle.disabled} accessibilityLabel={toggle.title} />
              </View>
            )))}
      </View>
    </BottomSheet>
  );
};
