import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useMemo, useState } from 'react';

import { VerifyPhrasePage, VerifyPhraseWord } from '../../../components/pages';
import { isPhraseWordAt, pickVerifyIndexes } from '../../../domain/recovery-phrase';
import { AFTER_WALLET_SETUP } from '../../../navigation/onboarding-routes';
import { OnboardingStackParamList } from '../../../navigation/types';
import { useOnboardingStore } from '../../../stores/onboarding.store';

// Asks for two random words of the phrase just shown; the backup counts as done only once both match.
export const VerifyPhraseScreen = ({ navigation }: NativeStackScreenProps<OnboardingStackParamList, 'VerifyPhrase'>): ReactElement => {
  const mnemonic = useOnboardingStore(state => state.mnemonic);
  const setPhraseSaved = useOnboardingStore(state => state.setPhraseSaved);
  const phrase = useMemo(() => mnemonic?.split(' ') ?? [], [mnemonic]);
  const [indexes] = useState(() => pickVerifyIndexes(phrase.length));
  const [values, setValues] = useState<string[]>(() => indexes.map(() => ''));
  const [incorrect, setIncorrect] = useState<boolean[]>(() => indexes.map(() => false));

  const words: VerifyPhraseWord[] = indexes.map((phraseIndex, index) => ({
    position: phraseIndex + 1,
    value: values[index],
    incorrect: incorrect[index],
  }));

  const handleChangeWord = (index: number, value: string): void => {
    setValues(current => current.map((item, itemIndex) => (itemIndex === index ? value : item)));
    setIncorrect(current => current.map((item, itemIndex) => (itemIndex === index ? false : item)));
  };

  const handleContinue = (): void => {
    const results = indexes.map((phraseIndex, index) => isPhraseWordAt(phrase, phraseIndex, values[index]));

    if (results.length === 0 || results.some(ok => !ok)) {
      setIncorrect(results.map(ok => !ok));
      return;
    }

    setPhraseSaved(true);
    navigation.navigate(AFTER_WALLET_SETUP);
  };

  return <VerifyPhrasePage words={words} onChangeWord={handleChangeWord} onContinue={handleContinue} onBack={navigation.goBack} />;
};
