import React, { ReactElement } from 'react';
import { Pressable, View } from 'react-native';

import { Button, Text } from '../../atoms';
import { AcknowledgeSheet, Screen, TopBar } from '../../molecules';
import { useStyles } from './verify-phrase.styles';

export interface VerifyPhraseChip {
  key: number;
  word: string;
  // Already placed in a slot.
  used: boolean;
}

export interface VerifyPhraseFinishSheet {
  visible: boolean;
  onBack: () => void;
  onContinue: () => void;
  onDismissed?: () => void;
}

export interface VerifyPhrasePageProps {
  // The word placed in each position of the phrase, null while empty.
  slots: (string | null)[];
  // Every word of the phrase in shuffled order.
  chips: VerifyPhraseChip[];
  onPickChip: (key: number) => void;
  onClearSlot: (index: number) => void;
  // Every slot is filled but the order is wrong.
  incorrect: boolean;
  canContinue: boolean;
  onContinue: () => void;
  onBack: () => void;
  // Asked once the order is right, before the backup counts as done.
  finishSheet: VerifyPhraseFinishSheet;
}

export const VerifyPhrasePage = ({ slots, chips, onPickChip, onClearSlot, incorrect, canContinue, onContinue, onBack, finishSheet }: VerifyPhrasePageProps): ReactElement => {
  const styles = useStyles();
  const half = Math.ceil(slots.length / 2);
  const columns = [
    { side: 'left', cells: slots.slice(0, half).map((word, index) => ({ word, index })) },
    { side: 'right', cells: slots.slice(half).map((word, index) => ({ word, index: half + index })) },
  ];

  return (
    <Screen
      header={<TopBar title='Recovery phrase' onBack={onBack} />}
      footer={<Button label='Continue' disabled={!canContinue} onPress={onContinue} testID='verify-phrase-continue' />}
    >
      <View style={styles.heading}>
        <Text variant='title' accessibilityRole='header'>Let’s confirm you got it right</Text>
        <Text variant='body' color='secondary'>If you lose or write this down incorrectly, you won’t be able to recover your funds.</Text>
      </View>
      <View style={styles.card} testID='verify-phrase-slots'>
        {columns.map(column => (
          <View key={column.side} style={styles.column}>
            {column.cells.map(({ word, index }) => (
              <Pressable
                key={index}
                accessibilityRole='button'
                accessibilityLabel={word ? `Word ${index + 1}, ${word}. Tap to remove.` : `Word ${index + 1}, empty`}
                disabled={word === null}
                onPress={() => onClearSlot(index)}
                style={styles.slot}
                hitSlop={4}
                testID={`verify-slot-${index + 1}`}
              >
                <Text variant='meta' color='secondary' tabular style={styles.slotIndex}>{index + 1}</Text>
                <Text variant='body' color={word === null ? 'secondary' : incorrect ? 'error' : 'primary'} numberOfLines={1} style={styles.slotWord}>
                  {word ?? 'Select word'}
                </Text>
              </Pressable>
            ))}
          </View>
        ))}
      </View>
      {incorrect && (
        <Text variant='meta' color='error' testID='verify-phrase-error'>The words are not in the right order. Tap a word to remove it.</Text>
      )}
      <View style={styles.chips}>
        {chips.map(chip => (
          <Pressable
            key={chip.key}
            accessibilityRole='button'
            accessibilityState={{ disabled: chip.used }}
            disabled={chip.used}
            onPress={() => onPickChip(chip.key)}
            style={({ pressed }) => [styles.chip, pressed && styles.chipPressed, chip.used && styles.chipUsed]}
            testID={`verify-chip-${chip.key}`}
          >
            <Text variant='meta' color={chip.used ? 'disabled' : 'primary'} numberOfLines={1} style={styles.chipLabel}>{chip.word}</Text>
          </Pressable>
        ))}
      </View>
      <AcknowledgeSheet
        visible={finishSheet.visible}
        icon='lock'
        title='Before you finish...'
        description='Make sure you wrote your recovery phrase down correctly and have a safe place to store it.'
        checkLabel='I understand'
        checkDescription='ADENA cannot recover my wallet if I lose this.'
        onBack={finishSheet.onBack}
        onContinue={finishSheet.onContinue}
        onDismissed={finishSheet.onDismissed}
        testID='verify-finish'
      />
    </Screen>
  );
};
