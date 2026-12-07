import { PasswordValidationError } from '@common/errors';
import { validateEmptyPassword } from '@common/validation';
import { Button, DefaultInput, ErrorText, Text } from '@components/atoms';
import { CapsLockWarning } from '@components/atoms/caps-lock-warning';
import useAppNavigate from '@hooks/use-app-navigate';
import { useCapsLock } from '@hooks/use-caps-lock';
import { useAdenaContext } from '@hooks/use-context';
import { useLoadAccounts } from '@hooks/use-load-accounts';
import { usePreventHistoryBack } from '@hooks/use-prevent-history-back';
import mixins from '@styles/mixins';
import { fonts } from '@styles/theme';
import { RoutePath } from '@types';
import type { JSX } from 'react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import styled, { useTheme } from 'styled-components';

const invalidPasswordMessage = new PasswordValidationError('INVALID_PASSWORD').message;
const text = 'Enter\nYour Password';

const Wrapper = styled.main`
  ${mixins.flex({ justify: 'stretch' })}
  width: 100%;
  height: 100%;
`;

export const Title = styled.p`
  ${fonts.header4};
  margin: 54px 0px 56px;
  white-space: pre-wrap;
  width: 100%;
`;

export const ForgetPwd = styled.button`
  display: inline-block;
  margin-top: 32px;
`;

export const Login = (): JSX.Element => {
  const { capsLockOn, capsLockHandlers } = useCapsLock();
  usePreventHistoryBack();

  const theme = useTheme();
  const { navigate } = useAppNavigate();
  const { walletService } = useAdenaContext();
  const location = useLocation();
  const [password, setPassword] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [validateState, setValidateState] = useState(true);
  const { loadAccounts } = useLoadAccounts();
  const [existWallet, setExistWallet] = useState(false);

  const availableLogin = useMemo(() => {
    return password.length > 0;
  }, [password]);

  useEffect(() => {
    walletService
      .existsWallet()
      .then((existWallet) => {
        if (!existWallet) {
          navigate(RoutePath.Home);
        }
        setExistWallet(existWallet);
      })
      .catch(() => navigate(RoutePath.Home));
  }, []);

  useEffect(() => {
    focusInput();
  }, [existWallet]);

  useEffect(() => {
    setValidateState(true);
  }, [password]);

  const focusInput = useCallback(() => {
    if (inputRef.current) {
      inputRef.current.focus();
    }
  }, [inputRef]);

  const login = async (): Promise<void> => {
    if (!availableLogin) {
      return;
    }

    try {
      if (validateEmptyPassword(password)) {
        const result = await walletService.equalsPassword(password);
        if (!result) {
          setValidateState(false);
          return;
        }
        await walletService.updatePassword(password);
        await setPassword('');
        await loadAccounts();
        navigate(RoutePath.Wallet);
        return;
      }
    }
    catch (e) {
      setValidateState(false);
      console.log(e);
    }
  };

  const onChangePasswordInput = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setPassword(e.target.value);
    },
    [password],
  );

  const onClickUnLockButton = (): Promise<void> => login();

  const onKeyEventUnLockButton = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter' && location.pathname === '/login') {
      login();
    }
  };

  const onClickForgotButton = (): void => navigate(RoutePath.ForgotPassword);

  return existWallet
    ? (
        <Wrapper>
          <Title>{text}</Title>
          <DefaultInput
            value={password}
            {...capsLockHandlers}
            type='password'
            placeholder='Password'
            onChange={onChangePasswordInput}
            onKeyDown={onKeyEventUnLockButton}
            error={!validateState}
            margin={!validateState || capsLockOn ? '0 0 12px' : undefined}
            ref={inputRef}
          />
          {!validateState && <ErrorText text={invalidPasswordMessage} />}
          <CapsLockWarning active={capsLockOn} />
          <ForgetPwd onClick={onClickForgotButton}>
            <Text type='body2Reg' color={theme.neutral.a}>
              Forgot Password?
            </Text>
          </ForgetPwd>
          <Button
            fullWidth
            onClick={onClickUnLockButton}
            margin='auto 0px 0px'
            disabled={!availableLogin}
          >
            <Text type='body1Bold'>Unlock</Text>
          </Button>
        </Wrapper>
      )
    : (
        <React.Fragment />
      );
};
