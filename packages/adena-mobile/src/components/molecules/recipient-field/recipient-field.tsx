import React, { ReactElement, Ref } from 'react';
import { TextInputInstance, TextInputProps } from 'react-native';

import { IconButton } from '../../atoms';
import { SearchField } from '../search-field';

export interface RecipientFieldProps extends Pick<TextInputProps, 'returnKeyType' | 'onSubmitEditing' | 'autoFocus'> {
  value: string;
  onChangeText: (value: string) => void;
  onScan: () => void;
  placeholder?: string;
  testID?: string;
  ref?: Ref<TextInputInstance>;
}

// Address search field with the QR scan button inside it.
export const RecipientField = ({ value, onChangeText, onScan, placeholder = 'Address', testID, ref, returnKeyType = 'done', ...inputProps }: RecipientFieldProps): ReactElement => (
  <SearchField
    {...inputProps}
    ref={ref}
    value={value}
    onChangeText={onChangeText}
    placeholder={placeholder}
    testID={testID}
    autoComplete='off'
    spellCheck={false}
    returnKeyType={returnKeyType}
    trailing={<IconButton icon='scan' accessibilityLabel='Scan QR code' onPress={onScan} />}
  />
);
