import Clipboard from '@react-native-clipboard/clipboard';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useRef, useState } from 'react';
import { Keyboard } from 'react-native';

import { AddWatchAccountPage } from '../../../components/pages';
import { toErrorMessage } from '../../../core/error-message';
import { useContainer } from '../../../di/container-provider';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { WATCH_ADDRESS_PREFIX } from '../../../services/account.service';
import { useSessionStore } from '../../../stores/session.store';
import { useToastStore } from '../../../stores/toast.store';
import { normalizeAddress } from '../../../utils/address';

// "Enter a wallet address": an address or a username resolved on the current network becomes a view-only account.
export const AddWatchAccountScreen = ({ navigation }: NativeStackScreenProps<MainStackParamList, 'AddWatchAccount'>): ReactElement => {
  const { accountService } = useContainer();
  const { network } = useWalletSnapshot();
  const bumpRevision = useSessionStore(state => state.bumpRevision);
  const showToast = useToastStore(state => state.show);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  const handleChangeValue = (next: string): void => {
    setValue(next);
    setError(undefined);
  };

  const handlePaste = async (): Promise<void> => {
    const text = await Clipboard.getString().catch(() => '');

    if (text.trim()) {
      handleChangeValue(text.trim());
    }
  };

  const handleSubmit = async (): Promise<void> => {
    if (!value.trim() || submittingRef.current) {
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setError(undefined);
    Keyboard.dismiss();

    try {
      const target = await accountService.resolveWatchTarget(value, network);
      const account = await accountService.addWatchAccount(target.address, network, target.username);

      bumpRevision();
      showToast(`${account.name} added`, 'success');
      navigation.popToTop();
    }
    catch (submitError) {
      setError(toErrorMessage(submitError));
    }
    finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <AddWatchAccountPage
      value={value}
      onChangeValue={handleChangeValue}
      onPaste={handlePaste}
      error={error}
      valid={normalizeAddress(value.trim(), WATCH_ADDRESS_PREFIX) !== null}
      submitting={submitting}
      onSubmit={handleSubmit}
      onBack={navigation.goBack}
    />
  );
};
