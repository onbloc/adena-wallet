import Clipboard from '@react-native-clipboard/clipboard';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import React, { ReactElement, useRef, useState } from 'react';
import { Keyboard } from 'react-native';

import { AddWatchAccountPage } from '../../../components/pages';
import { toErrorMessage } from '../../../core/error-message';
import { useContainer } from '../../../di/container-provider';
import { useDebouncedValue } from '../../../hooks/use-debounced-value';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { useWhenOnTop } from '../../../hooks/use-when-on-top';
import { MainStackParamList } from '../../../navigation/types';
import { queryKeys } from '../../../queries/query-keys';
import { looksLikeUsername, WATCH_ADDRESS_PREFIX } from '../../../services/account.service';
import { useSessionStore } from '../../../stores/session.store';
import { useToastStore } from '../../../stores/toast.store';
import { normalizeAddress } from '../../../utils/address';

const RESOLVE_DEBOUNCE_MS = 400;

// "Enter a wallet address": an address or a username resolved on the current network becomes a view-only account.
export const AddWatchAccountScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'AddWatchAccount'>): ReactElement => {
  const whenOnTop = useWhenOnTop(navigation, route.key);
  const { accountService } = useContainer();
  const { network } = useWalletSnapshot();
  const bumpRevision = useSessionStore(state => state.bumpRevision);
  const showToast = useToastStore(state => state.show);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const input = value.trim();
  const debounced = useDebouncedValue(input, RESOLVE_DEBOUNCE_MS);
  // A registered username shows the same valid state as an address; each input has its own query, so only the latest counts.
  const usernameQuery = useQuery({
    queryKey: queryKeys.watchTarget(network.id, debounced),
    queryFn: () => accountService.resolveWatchTarget(debounced, network),
    enabled: looksLikeUsername(debounced),
    retry: false,
    staleTime: 30_000,
  });
  const usernameResolved = debounced === input && looksLikeUsername(input) && usernameQuery.isSuccess;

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
      // Selected only when leaving: a dApp request opened meanwhile stays bound to the current account.
      const account = await accountService.addWatchAccount(target.address, network, target.username, { select: false });

      bumpRevision();
      showToast(`${account.name} added`, 'success');
      whenOnTop(() => {
        accountService.selectAccount(account.id);
        bumpRevision();
        navigation.popToTop();
      });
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
      valid={normalizeAddress(input, WATCH_ADDRESS_PREFIX) !== null || usernameResolved}
      submitting={submitting}
      onSubmit={handleSubmit}
      onBack={navigation.goBack}
    />
  );
};
