import { WalletResponseFailureType } from '@adena-wallet/sdk';
import { PasswordValidationError } from '@common/errors';
import { decodeParameter, parseParameters } from '@common/utils/client-utils';
import { validateEmptyPassword } from '@common/validation';
import { Button, DefaultInput, ErrorText, Text } from '@components/atoms';
import { CapsLockWarning } from '@components/atoms/caps-lock-warning';
import { useCapsLock } from '@hooks/use-caps-lock';
import { useAdenaContext, useWalletContext } from '@hooks/use-context';
import { useCurrentAccount } from '@hooks/use-current-account';
import { useLoadAccounts } from '@hooks/use-load-accounts';
import { InjectionMessageInstance } from '@inject/message';
import { ForgetPwd, Title } from '@pages/popup/certify/login';
import { WalletState } from '@states';
import mixins from '@styles/mixins';
import { RoutePath } from '@types';
import { isAirgapAccount } from 'adena-module';
import { useAtom } from 'jotai';
import type { JSX } from 'react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import styled, { useTheme } from 'styled-components';

import LoadingApproveTransaction from './loading-approve-transaction';

const text = 'Enter\nYour Password';
const Wrapper = styled.main`
  ${mixins.flex({ justify: 'stretch' })}
  width: 100%;
  height: 100%;
`;

export const ApproveLogin = (): JSX.Element => {
  const { capsLockOn, capsLockHandlers } = useCapsLock();
  const theme = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const { walletService } = useAdenaContext();
  const { initWallet } = useWalletContext();
  const [, setState] = useAtom(WalletState.state);
  const { state, loadAccounts } = useLoadAccounts();
  const { currentAccount } = useCurrentAccount();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<PasswordValidationError | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [requestData, setRequestData] = useState<{ [key in string]: any } | undefined>(undefined);

  const availableLogin = useMemo(() => {
    return password.length > 0;
  }, [password]);

  useEffect(() => {
    const data = parseParameters(location.search);
    const parsedData = decodeParameter(data['data']);
    setRequestData({ ...parsedData, hostname: data['hostname'] });
  }, []);

  useEffect(() => {
    switch (state) {
      case 'NONE':
        loadAccounts();
        break;
      case 'FINISH':
        redirect();
        break;
      case 'CREATE':
      case 'FAIL':
        chrome.runtime.sendMessage(
          InjectionMessageInstance.failure(WalletResponseFailureType.NO_ACCOUNT, requestData),
        );
        break;
      default:
        break;
    }
  }, [state]);

  useEffect(() => {
    focusInput();
  }, [state]);

  useEffect(() => {
    setError(null);
  }, [password]);

  const focusInput = useCallback(() => {
    if (inputRef.current) {
      inputRef.current.focus();
    }
  }, [inputRef]);

  const tryLoginApprove = async (password: string): Promise<void> => {
    if (!availableLogin) {
      return;
    }

    let currentError = null;
    try {
      validateEmptyPassword(password);

      const equalPassword = await walletService.equalsPassword(password);
      if (equalPassword) {
        await walletService.updatePassword(password);
        await initWallet();
        setPassword('');
        setState('FINISH');
        return;
      }
    }
    catch (error) {
      if (error instanceof PasswordValidationError) {
        currentError = new PasswordValidationError('INVALID_PASSWORD');
      }
    }
    if (currentError === null) {
      currentError = new PasswordValidationError('INVALID_PASSWORD');
    }
    setError(currentError);
  };

  const redirect = (): void => {
    // Widen to `string` so extension-local Cosmos identifiers (e.g.
    // ENABLE_COSMOS) are recognized until `@adena-wallet/sdk` ships Cosmos
    // enum entries.
    switch (requestData?.type as string | undefined) {
      case 'DO_CONTRACT':
        if (currentAccount === null || isAirgapAccount(currentAccount)) {
          navigate(RoutePath.ApproveSignFailed);
          return;
        }
        navigate(RoutePath.ApproveTransaction + location.search, { state: { requestData } });
        return;
      case 'SIGN_AMINO':
        if (currentAccount === null || isAirgapAccount(currentAccount)) {
          navigate(RoutePath.ApproveSignFailed);
          return;
        }
        navigate(RoutePath.ApproveSign + location.search, { state: { requestData } });
        return;
      case 'SIGN_TX':
        if (currentAccount === null || isAirgapAccount(currentAccount)) {
          navigate(RoutePath.ApproveSignFailed);
          return;
        }
        navigate(RoutePath.ApproveSignTransaction + location.search, { state: { requestData } });
        return;
      case 'SIGN_ARBITRARY':
        navigate(RoutePath.ApproveSignArbitrary + location.search, { state: { requestData } });
        return;
      case 'ADD_ESTABLISH':
        navigate(RoutePath.ApproveEstablish + location.search, { state: { requestData } });
        return;
      case 'ENABLE_COSMOS':
        navigate(RoutePath.ApproveEstablishCosmos + location.search, { state: { requestData } });
        return;
      case 'SIGN_COSMOS_AMINO':
      case 'SIGN_COSMOS_DIRECT':
        navigate(RoutePath.ApproveSignCosmos + location.search, { state: { requestData } });
        return;
      case 'GET_COSMOS_KEY':
        navigate(RoutePath.ApproveGetCosmosKey + location.search, { state: { requestData } });
        return;
      case 'ADD_NETWORK':
        navigate(RoutePath.ApproveAddingNetwork + location.search, { state: { requestData } });
        return;
      case 'SWITCH_NETWORK':
        navigate(RoutePath.ApproveChangingNetwork + location.search, { state: { requestData } });
        return;
      default:
        chrome.runtime.sendMessage(
          InjectionMessageInstance.failure(WalletResponseFailureType.UNEXPECTED_ERROR, requestData),
        );
        return;
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') tryLoginApprove(password);
  };

  const onChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => setPassword(e.target.value),
    [password],
  );

  const approveButtonClick = (): Promise<void> => tryLoginApprove(password);

  const onClickForgotButton = (): void => {
    navigate(RoutePath.ForgotPassword);
  };

  return (
    <>
      {state === 'LOGIN' || (state === 'LOADING' && password !== '')
        ? (
            <Wrapper>
              <Title>{text}</Title>
              <DefaultInput
                {...capsLockHandlers}
                type='password'
                placeholder='Password'
                value={password}
                onChange={onChange}
                onKeyDown={onKeyDown}
                error={error !== null}
                margin={error !== null || capsLockOn ? '0 0 12px' : undefined}
                ref={inputRef}
              />
              {error && <ErrorText text={error.message} />}
              <CapsLockWarning active={capsLockOn} />
              <ForgetPwd onClick={onClickForgotButton}>
                <Text type='body2Reg' color={theme.neutral.a}>
                  Forgot Password?
                </Text>
              </ForgetPwd>
              <Button
                fullWidth
                onClick={approveButtonClick}
                margin='auto 0px 0px'
                disabled={!availableLogin}
              >
                <Text type='body1Bold'>Unlock</Text>
              </Button>
            </Wrapper>
          )
        : (
            <LoadingApproveTransaction rightButtonText='Approve' />
          )}
    </>
  );
};
