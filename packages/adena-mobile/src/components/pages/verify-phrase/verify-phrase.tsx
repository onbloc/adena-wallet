import React, { ReactElement, useRef } from 'react';
import { TextInputInstance, View } from 'react-native';

import { Button } from '../../atoms';
import { PageHeading, Screen, TextField, TopBar } from '../../molecules';
import { styles } from './verify-phrase.styles';

export interface VerifyPhraseWord {
  // 1-based position in the phrase.
  position: number;
  value: string;
  // Set after a check found the word wrong; cleared on edit.
  incorrect?: boolean;
}

export interface VerifyPhrasePageProps {
  words: VerifyPhraseWord[];
  onChangeWord: (index: number, value: string) => void;
  onContinue: () => void;
  onBack: () => void;
}

export const VerifyPhrasePage = ({ words, onChangeWord, onContinue, onBack }: VerifyPhrasePageProps): ReactElement => {
  const inputsRef = useRef<(TextInputInstance | null)[]>([]);
  const filled = words.length > 0 && words.every(word => word.value.trim().length > 0);

  const handleSubmit = (index: number): void => {
    const next = inputsRef.current[index + 1];

    if (next) {
      next.focus();
    }
    else if (filled) {
      onContinue();
    }
  };

  return (
    <Screen
      header={<TopBar onBack={onBack} />}
      footer={<Button label='Continue' disabled={!filled} onPress={onContinue} testID='verify-phrase-continue' />}
    >
      <PageHeading
        title='Verify your recovery phrase'
        icon='success'
        description='Enter the words at these positions to confirm you saved your recovery phrase.'
      />
      <View style={styles.fields}>
        {words.map((word, index) => (
          <TextField
            key={word.position}
            ref={(input) => {
              inputsRef.current[index] = input;
            }}
            label={`Word #${word.position}`}
            value={word.value}
            onChangeText={value => onChangeWord(index, value)}
            error={word.incorrect ? 'Incorrect word. Check your recovery phrase.' : undefined}
            sensitive
            returnKeyType={index < words.length - 1 ? 'next' : 'done'}
            submitBehavior={index < words.length - 1 ? 'submit' : 'blurAndSubmit'}
            onSubmitEditing={() => handleSubmit(index)}
            testID={`verify-word-${index}`}
          />
        ))}
      </View>
    </Screen>
  );
};
