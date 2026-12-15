import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { IconButton, Text } from '../../atoms';
import { styles } from './key-value-row.styles';

export interface KeyValueRowProps {
  label: string;
  value: string;
  emphasis?: boolean;
  // Bold label with a muted value, as on the transaction detail.
  labelEmphasis?: boolean;
  multiline?: boolean;
  // Copies the full value when the displayed one is truncated.
  onCopy?: () => void;
  copyLabel?: string;
  // Opens the value elsewhere, e.g. a transaction on the explorer.
  onOpen?: () => void;
  openLabel?: string;
}

export const KeyValueRow = ({ label, value, emphasis = false, labelEmphasis = false, multiline = false, onCopy, copyLabel, onOpen, openLabel }: KeyValueRowProps): ReactElement => (
  <View style={[styles.row, multiline && styles.stacked, (onCopy || onOpen) && styles.centered]}>
    <Text variant={labelEmphasis ? 'row' : 'meta'} color={labelEmphasis ? 'primary' : 'secondary'}>{label}</Text>
    <View style={[styles.valueGroup, multiline ? styles.valueGroupStacked : styles.value]}>
      <Text
        variant={emphasis && !labelEmphasis ? 'row' : 'meta'}
        color={labelEmphasis ? 'secondary' : 'primary'}
        tabular
        selectable
        align={multiline ? 'left' : 'right'}
        style={[styles.value, multiline && styles.valueStacked]}
      >
        {value}
      </Text>
      {onCopy && <IconButton icon='copy' accessibilityLabel={copyLabel ?? `Copy ${label.toLowerCase()}`} size={32} onPress={onCopy} />}
      {onOpen && <IconButton icon='externalLink' accessibilityLabel={openLabel ?? `Open ${label.toLowerCase()}`} size={32} onPress={onOpen} />}
    </View>
  </View>
);
