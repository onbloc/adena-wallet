import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { Text } from '../../atoms';
import { useStyles } from './mnemonic-grid.styles';

// Word positions are fixed, so the position number is the stable identity.
interface MnemonicCell {
  number: number;
  word: string;
}

export interface MnemonicGridProps {
  words: string[];
  // Shows dots in place of every word, e.g. before the phrase is revealed.
  masked?: boolean;
  // 'surface' cells stand out when the grid sits on a subtle card.
  cellTone?: 'subtle' | 'surface';
  // 'plain' drops the cell chrome and numbers down each column (1-6 left, 7-12 right), for use inside a card.
  variant?: 'cells' | 'plain';
}

const MASK = '••••••';

const toCells = (words: string[]): MnemonicCell[] => words.map((word, position) => ({ number: position + 1, word }));

export const MnemonicGrid = ({ words, masked = false, cellTone = 'subtle', variant = 'cells' }: MnemonicGridProps): ReactElement => {
  const styles = useStyles();
  const cells = toCells(words);
  const label = masked ? 'Recovery phrase hidden' : 'Recovery phrase';

  if (variant === 'plain') {
    const half = Math.ceil(cells.length / 2);

    return (
      <View style={styles.columns} accessibilityLabel={label}>
        {([['left', cells.slice(0, half)], ['right', cells.slice(half)]] as const).map(([side, column]) => (
          <View key={side} style={styles.column}>
            {column.map(cell => (
              <View key={cell.number} style={styles.plainCell}>
                <Text variant='meta' color='secondary' tabular style={styles.plainIndex}>{cell.number}</Text>
                <Text variant='body' selectable={false} numberOfLines={1} style={styles.plainWord} testID={masked ? undefined : `mnemonic-word-${cell.number}`}>
                  {masked ? MASK : cell.word}
                </Text>
              </View>
            ))}
          </View>
        ))}
      </View>
    );
  }

  return (
    <View style={styles.grid} accessibilityLabel={label}>
      {cells.map(cell => (
        <View key={cell.number} style={[styles.cell, cellTone === 'surface' && styles.surfaceCell]}>
          <Text variant='meta' color='secondary' tabular style={styles.index}>{cell.number}</Text>
          <Text variant='row' selectable={false} testID={masked ? undefined : `mnemonic-word-${cell.number}`}>{masked ? MASK : cell.word}</Text>
        </View>
      ))}
    </View>
  );
};
