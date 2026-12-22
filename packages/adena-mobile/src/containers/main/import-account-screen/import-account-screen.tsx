import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useRef, useState } from 'react';
import { Keyboard } from 'react-native';

import { ImportWalletPage } from '../../../components/pages';
import { toErrorMessage } from '../../../core/error-message';
import { useContainer } from '../../../di/container-provider';
import { SecretImportMode } from '../../../domain/account';
import { useHideWhenInactive } from '../../../hooks/use-hide-when-inactive';
import { useScreenshotWarning } from '../../../hooks/use-screenshot-warning';
import { useWhenOnTop } from '../../../hooks/use-when-on-top';
import { MainStackParamList } from '../../../navigation/types';
import { useSessionStore } from '../../../stores/session.store';
import { useToastStore } from '../../../stores/toast.store';

// The wallet is unlocked here, so the vault is updated with the session key and no password is asked.
export const ImportAccountScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'ImportAccount'>): ReactElement => {
  const whenOnTop = useWhenOnTop(navigation, route.key);
  // A fixed mode (e.g. the recovery phrase a new HD account needs) hides the method switch.
  const fixedMode = route.params?.mode;
  const [mode, setMode] = useState(fixedMode ?? SecretImportMode.MNEMONIC);
  const { walletService, accountService } = useContainer();
  const bumpRevision = useSessionStore(state => state.bumpRevision);
  const showToast = useToastStore(state => state.show);
  const [secret, setSecret] = useState('');
  const [accountName, setAccountName] = useState('');
  const [error, setError] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const { hidden, reveal } = useHideWhenInactive();
  const submittingRef = useRef(false);
  const { warning: screenshotWarning, afterWarning } = useScreenshotWarning(navigation, route.key, !hidden && secret.trim() !== '');

  const submit = async (): Promise<void> => {
    if (!secret.trim() || submittingRef.current) {
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setError(undefined);
    Keyboard.dismiss();

    try {
      // Selected only when leaving: a dApp request opened meanwhile stays bound to the current account.
      const account = mode === SecretImportMode.MNEMONIC
        ? await walletService.addMnemonicKeyring(secret, accountName, { select: false })
        : await walletService.importPrivateKey(secret, accountName, { select: false });

      bumpRevision();
      showToast(`${account.name} imported`, 'success');
      // Leaving would take a pending screenshot warning with it.
      afterWarning(() => whenOnTop(() => {
        accountService.selectAccount(account.id);
        bumpRevision();
        navigation.popToTop();
      }));
    }
    catch (submitError) {
      setError(toErrorMessage(submitError));
    }
    finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleChangeSecret = (value: string): void => {
    setSecret(value);
    setError(undefined);
  };

  // A phrase is never carried into the private key field, or the other way round.
  const handleChangeMode = (next: SecretImportMode): void => {
    if (next === mode) {
      return;
    }

    setMode(next);
    setSecret('');
    setError(undefined);
  };

  const title = fixedMode === undefined
    ? 'Import wallet'
    : mode === SecretImportMode.MNEMONIC ? 'Import recovery phrase' : 'Import private key';

  return (
    <>
      <ImportWalletPage
        title={title}
        mode={mode}
        onChangeMode={fixedMode === undefined ? handleChangeMode : undefined}
        secret={secret}
        onChangeSecret={handleChangeSecret}
        hidden={hidden}
        onReveal={reveal}
        accountName={accountName}
        onChangeAccountName={setAccountName}
        error={error}
        submitting={submitting}
        submitLabel='Import'
        onSubmit={submit}
        onBack={navigation.goBack}
      />
      {screenshotWarning}
    </>
  );
};
