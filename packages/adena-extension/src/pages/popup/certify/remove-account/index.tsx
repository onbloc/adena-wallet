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
import { useRemoveAccount } from '@hooks/use-remove-account';
import { useResetScreen } from '@hooks/use-reset-status';
import { WalletState } from '@states';
import mixins from '@styles/mixins';
import { RoutePath } from '@types';
import { useAtom } from 'jotai';
import type { JSX } from 'react';
import React, { useRef, useState } from 'react';
import styled, { useTheme } from 'styled-components';

const content
  = 'Only proceed if you wish to remove this account from your wallet. You can always recover it with your seed phrase or your private key.';

export const RemoveAccount = (): JSX.Element => {
  const theme = useTheme();
  const { navigate } = useAppNavigate();
  const { currentAccount } = useCurrentAccount();
  const { wallet } = useWalletContext();
  const { availRemoveAccount, removeAccount } = useRemoveAccount();
  const { clear } = useClear();
  const [, setState] = useAtom(WalletState.state);
  const { isResetting, isResetFailed, errorText, cancel } = useResetScreen();
  // The checks before a reset are awaited, so a second click must not start over.
  const isRemovingRef = useRef(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const schedules = useLeftoverSchedules();
  const losingSigner = useAddressLosingSigner(wallet, currentAccount);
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
  const resetWallet = (): Promise<void> =>
    clear()
      .then((isDone) => {
        if (isDone) {
          navigate(RoutePath.Home);
        }
      })
      .catch(console.error);

  const remove = async (): Promise<void> => {
    // A failed reset drops what the checks below read, so it is only run again.
    if (isResetFailed) {
      await resetWallet();
      return;
    }
    if (!currentAccount) {
      return;
    }
    // `availRemoveAccount` reads `wallet.accounts`, so a null wallet (still
    // loading) would look exactly like "this is the last account" and reset the
    // whole vault. Bail out to the main screen instead of acting on a wallet we
    // cannot see.
    if (!wallet) {
      navigate(RoutePath.Wallet);
      return;
    }
    setState('LOADING');

    // Removing the only account leaves no wallet to return to, so the wallet is
    // reset instead. This is the exit path for a revoked session account that
    // was imported on its own.
    if (!(await availRemoveAccount())) {
      await resetWallet();
      return;
    }

    await removeAccount(currentAccount);
    navigate(RoutePath.Wallet);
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
      {isResetFailed && <ErrorText text={errorText} />}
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
