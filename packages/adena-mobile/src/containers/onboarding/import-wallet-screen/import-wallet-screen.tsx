import Clipboard from '@react-native-clipboard/clipboard';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useState } from 'react';
import { Linking } from 'react-native';

import { ImportPhrasePage } from '../../../components/pages';
import { ADENA_LINKS } from '../../../config/endpoints';
import { isValidMnemonic, normalizeMnemonic } from '../../../crypto/mnemonic';
import { useHideWhenInactive } from '../../../hooks/use-hide-when-inactive';
import { useScreenshotWarning } from '../../../hooks/use-screenshot-warning';
import { wipeIfStillCopied } from '../../../hooks/use-sensitive-clipboard';
import { OnboardingStackParamList } from '../../../navigation/types';
import { useOnboardingStore } from '../../../stores/onboarding.store';
import { useToastStore } from '../../../stores/toast.store';

export const ImportWalletScreen = ({ navigation, route }: NativeStackScreenProps<OnboardingStackParamList, 'ImportWallet'>): ReactElement => {
  const setMnemonic = useOnboardingStore(state => state.setMnemonic);
  const [phrase, setPhrase] = useState('');
  const [error, setError] = useState<string>();
  const { hidden, reveal } = useHideWhenInactive();
  const showToast = useToastStore(state => state.show);
  const { warning: screenshotWarning } = useScreenshotWarning(navigation, route.key, !hidden && phrase.trim() !== '');

  const handleChangePhrase = (value: string): void => {
    setPhrase(value);
    setError(undefined);
  };

  const handlePaste = async (): Promise<void> => {
    const text = await Clipboard.getString().catch(() => '');

    if (text.trim()) {
      reveal();
      handleChangePhrase(text.trim().split(/\s+/).join(' '));

      if (isValidMnemonic(text)) {
        // Compared as read, so spacing and capitals do not keep it on the clipboard.
        await wipeIfStillCopied(text);
      }
    }
  };

  const handleOpenHelp = (): void => {
    Linking.openURL(ADENA_LINKS.revealSeedPhrase).catch(() => showToast('Couldn’t open the link', 'error', { placement: 'top' }));
  };

  const handleSubmit = (): void => {
    if (!isValidMnemonic(phrase)) {
      setError('Check the words and their order.');
      return;
    }

    setMnemonic(normalizeMnemonic(phrase));
    navigation.navigate('SelectAccounts');
  };

  return (
    <>
      <ImportPhrasePage
        phrase={phrase}
        onChangePhrase={handleChangePhrase}
        onPaste={handlePaste}
        hidden={hidden}
        onReveal={reveal}
        error={error}
        onOpenHelp={handleOpenHelp}
        onSubmit={handleSubmit}
        onBack={navigation.goBack}
      />
      {screenshotWarning}
    </>
  );
};
