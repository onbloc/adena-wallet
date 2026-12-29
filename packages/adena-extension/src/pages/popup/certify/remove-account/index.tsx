import removeIcon from '@assets/icon-remove-blur.svg';
import { leftoverPermissionText, unreadLeftoverText } from '@common/ai/leftover-permissions';
import { ErrorText, Text } from '@components/atoms';
import { CancelAndConfirmButton } from '@components/molecules';
import {
  useAddressLosingSigner,
  useLeftoverSchedules,
  useWarningBeforeRead,
} from '@hooks/ai/use-leftover-schedules';
import useAppNavigate from '@hooks/use-app-navigate';
import { useClear } from '@hooks/use-clear';
import { useWalletContext } from '@hooks/use-context';
import { useCurrentAccount } from '@hooks/use-current-account';
import { RemoveAccountResult, useRemoveAccount } from '@hooks/use-remove-account';
import { useResetScreen } from '@hooks/use-reset-status';
import { WALLET_REPLACED_MESSAGE } from '@services/wallet/wallet';
import { WalletState } from '@states';
import mixins from '@styles/mixins';
import { RoutePath } from '@types';
import { useAtom } from 'jotai';
import type { JSX } from 'react';
import React, { useRef, useState } from 'react';
import styled, { useTheme } from 'styled-components';

const content
  = 'Only proceed if you wish to remove this account from your wallet. You can always recover it with your seed phrase or your private key.';

const FAILURE_MESSAGES: Record<Exclude<RemoveAccountResult, 'removed' | 'last'> | 'failed', string> = {
  'list-changed': 'The account list has changed. Please try again.',
  'wallet-replaced': WALLET_REPLACED_MESSAGE,
  failed: 'Failed to remove the account.',
};

export const RemoveAccount = (): JSX.Element => {
  const theme = useTheme();
  const { navigate } = useAppNavigate();
  const { currentAccount } = useCurrentAccount();
  // The account this screen was opened for, also after the wallet is read again.
  const targetRef = useRef(currentAccount);
  targetRef.current ??= currentAccount;
  const { wallet } = useWalletContext();
  const { removeAccount } = useRemoveAccount();
  const { clear } = useClear();
  const [state, setState] = useAtom(WalletState.state);
  const [errorMessage, setErrorMessage] = useState('');
  const { isResetting, isResetFailed, errorText, cancel } = useResetScreen();
  // The checks before a reset are awaited, so a second click must not start over.
  const isRemovingRef = useRef(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const schedules = useLeftoverSchedules();
  // For the account this screen was opened for, also once the wallet is read again.
  const losingSigner = useAddressLosingSigner(wallet, targetRef.current);
  // A failed reset may have dropped the records and the wallet read here.
  const [hasFailed, setHasFailed] = useState(false);
  if (isResetFailed && !hasFailed) {
    setHasFailed(true);
  }
  const isReset = hasFailed || (!!wallet && wallet.accounts.length <= 1);
  const advice = isReset ? (hasFailed ? 'none' : 'reset') : 'removal';
  // A reset forgets all of them, and without any the address does not matter.
  const leftovers = isReset || !schedules?.length
    ? schedules
    : losingSigner === undefined ? undefined : schedules.filter(({ owner }) => owner === losingSigner);
  const { text, holdsBack, keyProps } = useWarningBeforeRead(
    leftovers && leftoverPermissionText(leftovers, advice),
    unreadLeftoverText(advice),
    isResetFailed,
  );
  // What it said at the click stays: the accounts change before the screen is left.
  const [notice, setNotice] = useState(text);
  if (!isRemoving && notice !== text) {
    setNotice(text);
  }

  // A reset that did not remove the wallet stays here.
  const resetWallet = (onlyAccountId?: string): Promise<void> =>
    clear({ onlyAccountId, onKept: () => setErrorMessage(FAILURE_MESSAGES['list-changed']) })
      .then((isDone) => {
        if (isDone) {
          navigate(RoutePath.Home);
        }
      })
      .catch(console.error);

  const remove = async (): Promise<void> => {
    setErrorMessage('');
    // A failed reset drops what the checks below read, so it is only run again.
    if (isResetFailed) {
      await resetWallet();
      return;
    }
    const target = targetRef.current;
    if (!target) {
      return;
    }
    // The header names the current account; never remove another one than it shows.
    if (currentAccount?.id !== target.id) {
      navigate(RoutePath.Wallet);
      return;
    }
    // A wallet still loading shows no accounts, which must not read as "this is
    // the last one". Bail out instead of acting on a wallet we cannot see.
    if (!wallet) {
      navigate(RoutePath.Wallet);
      return;
    }
    setState('LOADING');

    const result = await removeAccount(target).catch((error) => {
      console.error(error);
      return 'failed' as const;
    });
    if (result === 'removed') {
      navigate(RoutePath.Wallet);
      return;
    }
    setState(state);

    // Removing the only account leaves no wallet to return to, so the wallet is
    // reset instead. This is the exit path for a revoked session account that
    // was imported on its own.
    if (result === 'last') {
      await resetWallet(target.id);
      return;
    }
    setErrorMessage(FAILURE_MESSAGES[result]);
  };

  const removeButtonClick = async (event: React.MouseEvent): Promise<void> => {
    if (isRemovingRef.current || holdsBack(event)) {
      return;
    }
    isRemovingRef.current = true;
    setIsRemoving(true);
    try {
      await remove();
    }
    finally {
      isRemovingRef.current = false;
      setIsRemoving(false);
    }
  };

  return (
    <Wrapper>
      <img src={removeIcon} alt='Remove Account image' />
      <Text type='header4' margin='23px 0px 12px'>
        Remove Account
      </Text>
      <Text type='body1Reg' color={theme.neutral.a} textAlign='center'>
        {content}
      </Text>
      {notice && (
        <Text role='note' type='captionReg' color={theme.neutral.a} textAlign='center' margin='12px 0px'>
          {notice}
        </Text>
      )}
      {(isResetFailed || errorMessage) && <ErrorText text={isResetFailed ? errorText : errorMessage} />}
      <CancelAndConfirmButton
        cancelButtonProps={{ onClick: cancel, props: { disabled: isResetting } }}
        confirmButtonProps={{
          onClick: removeButtonClick,
          text: 'Remove',
          hierarchy: 'danger',
          props: { disabled: isResetting, ...keyProps },
        }}
      />
    </Wrapper>
  );
};

const Wrapper = styled.main`
  ${mixins.flex({ justify: 'flex-start' })};
  width: 100%;
  height: 100%;
  padding-top: 56px;
  overflow-y: auto;
`;
