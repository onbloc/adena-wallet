import React, { ReactElement, useState } from 'react';
import { Pressable, View } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Icon, Text } from '../../atoms';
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
  // 'plain' drops the cell chrome and numbers down each column (first half left, the rest right), for use inside a card.
  variant?: 'cells' | 'plain';
  // 'plain' only: long phrases show the first COLLAPSED_COUNT words until "Show more" is pressed.
  collapsible?: boolean;
}

const MASK = '••••••';
const COLLAPSED_COUNT = 14;

const toCells = (words: string[]): MnemonicCell[] => words.map((word, position) => ({ number: position + 1, word }));

export const MnemonicGrid = ({ words, masked = false, cellTone = 'subtle', variant = 'cells', collapsible = false }: MnemonicGridProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const [expanded, setExpanded] = useState(false);
  const cells = toCells(words);
  const label = masked ? 'Recovery phrase hidden' : 'Recovery phrase';

  if (variant === 'plain') {
    const collapsed = collapsible && !expanded && cells.length > COLLAPSED_COUNT;
    const visible = collapsed ? cells.slice(0, COLLAPSED_COUNT) : cells;
    const half = Math.ceil(visible.length / 2);

    return (
      <View style={styles.plain}>
        <View style={styles.columns} accessibilityLabel={label}>
          {([['left', visible.slice(0, half)], ['right', visible.slice(half)]] as const).map(([side, column]) => (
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
        {collapsed && (
          <Pressable accessibilityRole='button' accessibilityState={{ expanded: false }} onPress={() => setExpanded(true)} style={styles.showMore} hitSlop={8} testID='mnemonic-show-more'>
            <Text variant='meta' color='secondary'>Show more</Text>
            <Icon name='chevronDown' size={16} color={colors.icon.secondary} />
          </Pressable>
        )}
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
