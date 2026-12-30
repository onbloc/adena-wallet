import { PasswordValidationError, WalletError } from '@common/errors';
import { evaluatePassword, EvaluatePasswordResult } from '@common/utils/password-utils';
import {
  validateEmptyPassword,
  validateNotMatchConfirmPassword,
  validatePasswordComplexity,
} from '@common/validation';
import useAppNavigate from '@hooks/use-app-navigate';
import { useAdenaContext } from '@hooks/use-context';
import useIndicatorStep, {
  UseIndicatorStepReturn,
} from '@hooks/wallet/broadcast-transaction/use-indicator-step';
import { pendingWalletStore } from '@services/wallet/pending-wallet-store';
import { RoutePath } from '@types';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export type UseCreatePasswordScreenReturn = {
  passwordState: {
    value: string;
    evaluationResult: EvaluatePasswordResult | null;
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
    errorMessage: string;
    error: boolean;
    ref: React.RefObject<HTMLInputElement | null>;
  };
  confirmPasswordState: {
    value: string;
    evaluationResult: EvaluatePasswordResult | null;
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
    error: boolean;
  };
  termsState: {
    value: boolean;
    onChange: () => void;
  };
  errorMessage: string;
  buttonState: {
    onClick: () => void;
    disabled: boolean;
  };
  indicatorInfo: UseIndicatorStepReturn;
  validateMatchPassword: () => boolean;
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  clearPassword: () => void;
};

export const useCreatePasswordScreen = (): UseCreatePasswordScreenReturn => {
  const { walletService, accountService, sessionRepository } = useAdenaContext();
  const indicatorInfo = useIndicatorStep({});
  const { navigate } = useAppNavigate<RoutePath.WebCreatePassword>();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const consumedRef = useRef(false);
  const [inputs, setInputs] = useState({
    password: '',
    confirmPassword: '',
  });
  const [terms, setTerms] = useState(false);
  const [isPasswordError, setIsPasswordError] = useState(false);
  const [isConfirmPasswordError, setIsConfirmPasswordError] = useState(false);
  const { password, confirmPassword } = inputs;
  const [errorMessage, setErrorMessage] = useState('');
  // Kept apart: saving clears the inputs, which clears the message above.
  const [saveErrorMessage, setSaveErrorMessage] = useState('');
  const [passwordErrorMessage, setPasswordErrorMessage] = useState('');

  const disabledCreateButton = useMemo(() => {
    return !terms || !password || !confirmPassword;
  }, [terms, password, confirmPassword]);

  const passwordEvaluationResult = useMemo(() => {
    if (password.length > 0) {
      return evaluatePassword(password);
    }
    return null;
  }, [password]);

  const confirmPasswordEvaluationResult = useMemo(() => {
    if (confirmPassword.length > 0) {
      return evaluatePassword(confirmPassword);
    }
    return null;
  }, [confirmPassword]);

  const _validateConfirmPassword = (validationPassword?: boolean): boolean => {
    try {
      if (validateNotMatchConfirmPassword(password, confirmPassword)) return true;
    }
    catch (error) {
      if (error instanceof PasswordValidationError) {
        switch (error.getType()) {
          case 'NOT_MATCH_CONFIRM_PASSWORD':
            setIsConfirmPasswordError(true);
            break;
          default:
            break;
        }
        if (validationPassword) {
          setErrorMessage(error.message);
        }
      }
    }
    return false;
  };

  const _validateInputPassword = (): boolean => {
    try {
      validateEmptyPassword(password);
      validatePasswordComplexity(password);
      return true;
    }
    catch (error) {
      console.log(error);
      setIsPasswordError(true);
      if (error instanceof PasswordValidationError) {
        setPasswordErrorMessage(error.message);
      }
    }
    return false;
  };

  const validateMatchPassword = (): boolean => {
    const validatedInputPassword = _validateInputPassword();
    const validatedConfirmPassword = _validateConfirmPassword(validatedInputPassword);

    try {
      if (validatedInputPassword && validatedConfirmPassword) {
        return true;
      }
    }
    catch (error) {
      console.error(error);
    }
    return false;
  };

  const clearPassword = (): void => {
    setInputs({ password: '', confirmPassword: '' });
  };

  const _saveWalletByPassword = async (password: string): Promise<boolean> => {
    const wallet = pendingWalletStore.consume();
    const postSave = pendingWalletStore.consumePostSave();
    if (!wallet) {
      navigate(RoutePath.WebWalletCreate, { replace: true });
      return false;
    }
    consumedRef.current = true;
    try {
      await walletService.saveNewWallet(wallet, password);
      // Saved: without this the wallet opens on its first account, so it is not a failed setup.
      await accountService.changeCurrentAccount(wallet.currentAccount).catch(console.warn);
      if (postSave) {
        // Session-import bootstrap: SESSIONS entry is paired with the new
        // vault. A failure here leaves the vault intact without metadata;
        // the user can re-import via the regular commit path after unlock.
        await sessionRepository.setMany(postSave.sessions);
      }
      return true;
    }
    finally {
      // Zeroize Uint8Array seed/entropy/privateKey buffers via sodium.memzero,
      // covering both success and failure paths.
      wallet.destroy();
      setInputs({ password: '', confirmPassword: '' });
    }
  };

  const onChangePassword = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const { name, value } = e.target;
      setInputs({ ...inputs, [name]: value });
    },
    [inputs],
  );

  const toggleTermState = useCallback((): void => {
    setTerms((prev: boolean) => !prev);
  }, []);

  const onClickCreateButton = async (): Promise<void> => {
    const validated = validateMatchPassword();
    if (!validated) {
      return;
    }

    setSaveErrorMessage('');
    _saveWalletByPassword(password)
      .then((saved) => {
        if (saved) {
          navigate(RoutePath.WebWalletAllSet);
        }
      })
      .catch((error) => {
        console.error(error);
        if (error instanceof WalletError && error.getType() === 'ALREADY_EXISTS') {
          setSaveErrorMessage('A wallet already exists. Please reload this page.');
        }
      });
  };

  const onKeyDownInput = useCallback(
    () =>
      (e: React.KeyboardEvent<HTMLInputElement>): void => {
        if (e.key === 'Enter') {
          if (disabledCreateButton) {
            return;
          }
          onClickCreateButton();
        }
      },
    [disabledCreateButton, onClickCreateButton],
  );

  useEffect(() => {
    setIsPasswordError(false);
    setIsConfirmPasswordError(false);
    setErrorMessage('');
    setPasswordErrorMessage('');
  }, [password, confirmPassword]);

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.focus();
    }
  }, [inputRef]);

  // Guard against direct entry / refresh: if the entry hook has not parked a
  // wallet in the store, redirect to the start of the create flow rather than
  // rendering an unsavable password form.
  useEffect(() => {
    if (!pendingWalletStore.has()) {
      navigate(RoutePath.WebWalletCreate, { replace: true });
    }
  }, []);

  // Wipe on unmount when the user leaves without committing, covers back
  // navigation, manual route change, and tab close. Skipped if save already
  // consumed the wallet (destroy ran in the finally block).
  useEffect(() => {
    return (): void => {
      if (!consumedRef.current) {
        pendingWalletStore.clear();
      }
    };
  }, []);

  return {
    indicatorInfo,
    passwordState: {
      value: password,
      evaluationResult: passwordEvaluationResult,
      onChange: onChangePassword,
      error: isPasswordError,
      errorMessage: passwordErrorMessage,
      ref: inputRef,
    },
    confirmPasswordState: {
      value: confirmPassword,
      evaluationResult: confirmPasswordEvaluationResult,
      onChange: onChangePassword,
      error: isConfirmPasswordError,
    },
    termsState: {
      value: terms,
      onChange: toggleTermState,
    },
    errorMessage: errorMessage || saveErrorMessage,
    buttonState: {
      onClick: onClickCreateButton,
      disabled: disabledCreateButton,
    },
    validateMatchPassword,
    onKeyDown: onKeyDownInput,
    clearPassword,
  };
};
