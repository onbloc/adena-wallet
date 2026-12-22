import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useMemo, useRef, useState } from 'react';

import { VerifyPhrasePage } from '../../../components/pages';
import { usePhraseQuiz } from '../../../hooks/use-phrase-quiz';
import { useScreenshotWarning } from '../../../hooks/use-screenshot-warning';
import { AFTER_WALLET_SETUP } from '../../../navigation/onboarding-routes';
import { OnboardingStackParamList } from '../../../navigation/types';
import { useOnboardingStore } from '../../../stores/onboarding.store';

// The phrase just shown, put back in order; the backup counts as done once it matches and the user acknowledges it.
export const VerifyPhraseScreen = ({ navigation, route }: NativeStackScreenProps<OnboardingStackParamList, 'VerifyPhrase'>): ReactElement => {
  const mnemonic = useOnboardingStore(state => state.mnemonic);
  const setPhraseSaved = useOnboardingStore(state => state.setPhraseSaved);
  const phrase = useMemo(() => mnemonic?.split(' ') ?? [], [mnemonic]);
  const quiz = usePhraseQuiz(phrase);
  const [finishVisible, setFinishVisible] = useState(false);
  const finishRef = useRef(false);
  const { warning: screenshotWarning, afterWarning } = useScreenshotWarning(navigation, route.key, phrase.length > 0);

  const handleOpenFinish = (): void => {
    if (quiz.correct) {
      finishRef.current = false;
      setFinishVisible(true);
    }
  };

  const handleFinish = (): void => {
    finishRef.current = true;
    setFinishVisible(false);
  };

  // Moves on once the sheet is gone, so the next screen is not pushed under it.
  const handleFinishDismissed = (): void => {
    if (finishRef.current) {
      finishRef.current = false;
      setPhraseSaved(true);
      afterWarning(() => navigation.navigate(AFTER_WALLET_SETUP));
    }
  };

  return (
    <>
      <VerifyPhrasePage
        slots={quiz.slots}
        chips={quiz.chips}
        onPickChip={quiz.pick}
        onClearSlot={quiz.clear}
        incorrect={quiz.complete && !quiz.correct}
        canContinue={quiz.correct}
        onContinue={handleOpenFinish}
        onBack={navigation.goBack}
        finishSheet={{ visible: finishVisible, onBack: () => setFinishVisible(false), onContinue: handleFinish, onDismissed: handleFinishDismissed }}
      />
      {screenshotWarning}
    </>
  );
};
