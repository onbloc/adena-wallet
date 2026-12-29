import removeIcon from '@assets/icon-remove-blur.svg';
import { leftoverPermissionText, unreadLeftoverText } from '@common/ai/leftover-permissions';
import { ErrorText, Text } from '@components/atoms';
import { CancelAndConfirmButton } from '@components/molecules';
import { useLeftoverSchedules, useWarningBeforeRead } from '@hooks/ai/use-leftover-schedules';
import useAppNavigate from '@hooks/use-app-navigate';
import { useClear } from '@hooks/use-clear';
import { useResetScreen } from '@hooks/use-reset-status';
import mixins from '@styles/mixins';
import { RoutePath } from '@types';
import type { JSX } from 'react';
import React, { useState } from 'react';
import styled, { useTheme } from 'styled-components';

const content
  = 'This will remove all accounts from this wallet. As your seed phrase and keys are only stored on this device, Adena cannot recover them once reset.';

const forgotPasswordContent
  = 'Adena cannot recover your password for you. You can only reset your password with your seed phrase.';

export const ResetWallet = (): JSX.Element => {
  const theme = useTheme();
  const { navigate, params } = useAppNavigate<RoutePath.ResetWallet>();
  const { clear } = useClear();
  const { isResetting, isResetFailed, errorText, cancel } = useResetScreen();
  // A failed reset may have dropped the records, also while it is run again.
  const [hasFailed, setHasFailed] = useState(false);
  if (isResetFailed && !hasFailed) {
    setHasFailed(true);
  }
  const isForgotPassword = params?.from === 'forgot-password';
  const advice = isForgotPassword || hasFailed ? 'none' : 'reset';
  const leftovers = useLeftoverSchedules();
  const { text: notice, holdsBack, keyProps } = useWarningBeforeRead(
    leftovers && leftoverPermissionText(leftovers, advice),
    unreadLeftoverText(advice),
    isResetFailed,
  );

  const resetButtonClick = (event: React.MouseEvent): void => {
    if (holdsBack(event)) {
      return;
    }
    // A reset that did not remove the wallet stays here.
    clear()
      .then(isDone => isDone && navigate(RoutePath.Home))
      .catch(console.error);
  };

  return (
    <Wrapper>
      <img src={removeIcon} alt='Reset Wallet image' />
      <Text type='header4' margin='23px 0px 12px'>
        Reset Wallet
      </Text>
      <Text type='body1Reg' color={theme.neutral.a} textAlign='center'>
        {isForgotPassword ? forgotPasswordContent : content}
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
          onClick: resetButtonClick,
          text: 'Reset',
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
