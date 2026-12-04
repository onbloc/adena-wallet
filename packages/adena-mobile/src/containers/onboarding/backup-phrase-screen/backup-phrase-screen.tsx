import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useState } from 'react';

import { BackupPhrasePage } from '../../../components/pages';
import { useHideWhenInactive } from '../../../hooks/use-hide-when-inactive';
import { useSensitiveClipboard } from '../../../hooks/use-sensitive-clipboard';
import { AFTER_WALLET_SETUP } from '../../../navigation/onboarding-routes';
import { OnboardingStackParamList } from '../../../navigation/types';
import { useOnboardingStore } from '../../../stores/onboarding.store';

export const BackupPhraseScreen = ({ navigation }: NativeStackScreenProps<OnboardingStackParamList, 'BackupPhrase'>): ReactElement => {
  const mnemonic = useOnboardingStore(state => state.mnemonic);
  const setPhraseSaved = useOnboardingStore(state => state.setPhraseSaved);
  const [revealed, setRevealed] = useState(false);
  const { hidden, reveal } = useHideWhenInactive();
  const clipboard = useSensitiveClipboard();

  const handleReveal = (): void => {
    setRevealed(true);
    reveal();
  };

  const handleCopy = (): void => {
    if (mnemonic) {
      clipboard.copy(
        mnemonic,
        clipboard.outlivesBackground
          ? 'Recovery phrase copied. The clipboard clears in 60 seconds.'
          : 'Recovery phrase copied. The clipboard clears in 60 seconds or when you leave Adena.',
      );
    }
  };

  const handleContinue = (): void => {
    setPhraseSaved(true);
    navigation.navigate(AFTER_WALLET_SETUP);
  };

  return (
    <BackupPhrasePage
      words={mnemonic?.split(' ') ?? []}
      masked={!revealed || hidden}
      onReveal={handleReveal}
      onCopy={handleCopy}
      canContinue={revealed}
      onContinue={handleContinue}
      onBack={navigation.goBack}
    />
  );
};
