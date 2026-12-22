import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { isCoveredBySheet } from '../../../components/molecules';
import { RecoveryPhrasePage, VerifyPhrasePage } from '../../../components/pages';
import { useContainer } from '../../../di/container-provider';
import { usePasswordGate } from '../../../hooks/use-password-gate';
import { usePhraseQuiz } from '../../../hooks/use-phrase-quiz';
import { useScreenshotWarning } from '../../../hooks/use-screenshot-warning';
import { useSensitiveClipboard } from '../../../hooks/use-sensitive-clipboard';
import { MainStackParamList } from '../../../navigation/types';
import { useSessionStore } from '../../../stores/session.store';

const NO_WORDS: string[] = [];

// From Settings the phrase is shown after a privacy notice. In the backup flow (`backup`) it is shown, then
// put back in order; only then does the backup count as done.
export const RecoveryPhraseScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'RecoveryPhrase'>): ReactElement => {
  const { walletService, backupReminder } = useContainer();
  const { keyringId } = route.params;
  const backupFlow = route.params.backup === true;
  const bumpRevision = useSessionStore(state => state.bumpRevision);
  const [words, setWords] = useState<string[]>();
  const [privacyVisible, setPrivacyVisible] = useState(!backupFlow);
  const [verifying, setVerifying] = useState(false);
  const [finishVisible, setFinishVisible] = useState(false);
  const finishRef = useRef(false);
  const verifyingRef = useRef(false);
  // Bumped on every hide so a reveal still in flight cannot show the phrase afterwards.
  const revealEpochRef = useRef(0);
  const clipboard = useSensitiveClipboard();
  const { clear: clearClipboard } = clipboard;
  const quiz = usePhraseQuiz(words ?? NO_WORDS);
  const { warning: screenshotWarning, afterWarning } = useScreenshotWarning(navigation, route.key, words !== undefined);

  useEffect(() => {
    verifyingRef.current = verifying;
  }, [verifying]);

  const reveal = usePasswordGate(async (password) => {
    const epoch = revealEpochRef.current;
    const mnemonic = await walletService.revealMnemonic(keyringId, password);

    if (epoch === revealEpochRef.current) {
      setWords(mnemonic.split(' '));

      // Seen once from Settings, the phrase counts as backed up; the backup flow waits for the verification.
      if (!backupFlow) {
        backupReminder.clear(keyringId);
        bumpRevision();
      }
    }
  }, { prompt: { title: 'Show recovery phrase', cancel: 'Use password' } });
  const { onClose: closeRevealSheet } = reveal.sheetProps;

  // Drop the revealed phrase when leaving the screen or the app stops being active (app switcher snapshot).
  // The clipboard hook handles app state (and the native sensitive copy) on its own; FLAG_SECURE and the
  // iOS privacy cover protect every window app-wide.
  useEffect(() => {
    const hideWords = (): void => {
      revealEpochRef.current += 1;
      setWords(undefined);
      setVerifying(false);
      setFinishVisible(false);
      // A finish confirmed while the sheet was still leaving no longer counts.
      finishRef.current = false;
    };
    const unsubscribeBlur = navigation.addListener('blur', () => {
      // The password sheet is a route over this screen, not a departure from it.
      if (isCoveredBySheet(navigation)) {
        return;
      }

      hideWords();
      closeRevealSheet();
      clearClipboard();
    });
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'inactive' || state === 'background') {
        hideWords();
      }
    });

    return (): void => {
      unsubscribeBlur();
      appState.remove();
    };
  }, [navigation, clearClipboard, closeRevealSheet]);

  // Back (including the Android button) from the verification returns to the phrase.
  useEffect(() => navigation.addListener('beforeRemove', (event) => {
    if (verifyingRef.current && !finishRef.current) {
      event.preventDefault();
      setVerifying(false);
    }
  }), [navigation]);

  const handleCopy = (): void => {
    if (words) {
      clipboard.copy(
        words.join(' '),
        clipboard.outlivesBackground
          ? 'Recovery phrase copied. The clipboard clears in 60 seconds.'
          : 'Recovery phrase copied. The clipboard clears in 60 seconds or when you leave Adena.',
      );
    }
  };

  // Native sheets present one at a time, so the password sheet follows once the notice is gone.
  const handleView = (): void => {
    setPrivacyVisible(false);
    reveal.open();
  };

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

  // Leaves once the sheet is gone, back to where the backup started.
  const handleFinishDismissed = (): void => {
    if (finishRef.current) {
      backupReminder.clear(keyringId);
      bumpRevision();
      // Only leaving waits for a screenshot warning: the backup counts even if the app is left meanwhile.
      afterWarning(() => navigation.popTo('Main'));
    }
  };

  if (verifying && words) {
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
          onBack={() => setVerifying(false)}
          finishSheet={{ visible: finishVisible, onBack: () => setFinishVisible(false), onContinue: handleFinish, onDismissed: handleFinishDismissed }}
        />
        {screenshotWarning}
      </>
    );
  }

  return (
    <>
      <RecoveryPhrasePage
        words={words}
        onOpenPasswordSheet={backupFlow ? reveal.open : (): void => setPrivacyVisible(true)}
        passwordSheet={reveal.sheetProps}
        onCopy={handleCopy}
        onBack={navigation.goBack}
        privacySheet={backupFlow
          ? undefined
          : { visible: privacyVisible, onClose: () => setPrivacyVisible(false), onView: handleView }}
        onContinue={backupFlow ? (): void => setVerifying(true) : undefined}
      />
      {screenshotWarning}
    </>
  );
};
