import removeIcon from '@assets/icon-remove-blur.svg';
import { ErrorText, Text } from '@components/atoms';
import { CancelAndConfirmButton } from '@components/molecules';
import useAppNavigate from '@hooks/use-app-navigate';
import { useClear } from '@hooks/use-clear';
import { useResetScreen } from '@hooks/use-reset-status';
import mixins from '@styles/mixins';
import { RoutePath } from '@types';
import type { JSX } from 'react';
import React from 'react';
import styled, { useTheme } from 'styled-components';

const content
  = 'This will remove all accounts from this wallet. As your seed phrase and keys are only stored on this device, Adena cannot recover them once reset.';

const forgotPasswordContent
  = 'Adena cannot recover your password for you. You can only reset your password with your seed phrase.';

export const ResetWallet = (): JSX.Element => {
  const theme = useTheme();
  const { navigate, params } = useAppNavigate<RoutePath.ResetWallet>();
  const { clear } = useClear();
  const { isResetting, isResetFailed, cancel } = useResetScreen();

  const resetButtonClick = (): void => {
    // A reset that failed, or has to be confirmed again, stays here.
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
        {params?.from === 'forgot-password' ? forgotPasswordContent : content}
      </Text>
      {isResetFailed && <ErrorText text='Could not reset the wallet. Please try again.' />}
      <CancelAndConfirmButton
        cancelButtonProps={{ onClick: cancel, props: { disabled: isResetting } }}
        confirmButtonProps={{
          onClick: resetButtonClick,
          text: 'Reset',
          hierarchy: 'danger',
          props: { disabled: isResetting },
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
