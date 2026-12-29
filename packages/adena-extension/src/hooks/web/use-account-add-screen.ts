import { waitForRun } from '@common/utils/timeout-utils';
import useAppNavigate from '@hooks/use-app-navigate';
import { useAdenaContext, useWalletContext } from '@hooks/use-context';
import { useCurrentAccount } from '@hooks/use-current-account';
import useIndicatorStep, {
  UseIndicatorStepReturn,
} from '@hooks/wallet/broadcast-transaction/use-indicator-step';
import { RoutePath } from '@types';
import { isHDWalletKeyring, SeedAccount } from 'adena-module';
import { useCallback, useMemo, useRef, useState } from 'react';

import useQuestionnaire from './use-questionnaire';

interface KeyringInfo {
  index: number;
  keyringId: string;
  accountCount: number;
}

export type UseAccountAddScreenReturn = {
  indicatorInfo: UseIndicatorStepReturn;
  step: AccountAddStateType;
  keyringInfos: KeyringInfo[];
  setStep: React.Dispatch<React.SetStateAction<AccountAddStateType>>;
  addAccount: (keyringId?: string) => Promise<void>;
  onClickGoBack: () => void;
  onClickNext: () => void;
};

export type AccountAddStateType = 'INIT' | 'SELECT_SEED_PHRASE' | 'CREATE_ACCOUNT';

const useAccountAddScreen = (): UseAccountAddScreenReturn => {
  const { navigate } = useAppNavigate<RoutePath.WebAccountAdd>();
  const { ableToSkipQuestionnaire } = useQuestionnaire();
  const { wallet } = useWalletContext();
  const { walletService } = useAdenaContext();
  const { changeCurrentAccount } = useCurrentAccount();
  // Each call adds the next account, so one run at a time.
  const isAddingRef = useRef(false);

  const hasMultiSeedPhrase = useMemo(() => {
    if (!wallet) {
      return false;
    }
    return wallet.keyrings.filter(isHDWalletKeyring).length > 1;
  }, [wallet]);

  const getInitializeStep = (): AccountAddStateType => {
    if (!wallet) {
      return 'INIT';
    }

    if (hasMultiSeedPhrase) {
      return 'SELECT_SEED_PHRASE';
    }

    return 'CREATE_ACCOUNT';
  };

  const [step, setStep] = useState<AccountAddStateType>(getInitializeStep());

  const accountAddStepNo = hasMultiSeedPhrase
    ? {
        INIT: 0,
        SELECT_SEED_PHRASE: 1,
      }
    : {
        INIT: 0,
        SELECT_SEED_PHRASE: 0,
      };

  const indicatorInfo = useIndicatorStep<string>({
    stepMap: accountAddStepNo,
    currentState: step,
    hasQuestionnaire: true,
  });

  const keyringInfos = useMemo(() => {
    if (!wallet) {
      return [];
    }

    const accounts = wallet.accounts;

    return wallet.keyrings.filter(isHDWalletKeyring).map((keyring, index) => ({
      index,
      keyringId: keyring.id,
      accountCount: accounts.filter(account => account.keyringId === keyring.id).length,
    }));
  }, [wallet]);

  const onClickGoBack = useCallback(() => {
    switch (step) {
      case 'INIT':
        navigate(RoutePath.WebAdvancedOption);
        break;
      case 'SELECT_SEED_PHRASE':
      case 'CREATE_ACCOUNT':
        if (wallet) {
          navigate(RoutePath.WebAdvancedOption);
          break;
        }
        setStep('INIT');
        break;
      default:
        break;
    }
  }, [step]);

  const onClickNext = useCallback(async () => {
    if (step === 'INIT') {
      if (!ableToSkipQuestionnaire) {
        navigate(RoutePath.WebQuestionnaire, {
          state: {
            callbackPath: RoutePath.WebAccountAdd,
          },
        });
        return;
      }

      if (hasMultiSeedPhrase) {
        setStep('SELECT_SEED_PHRASE');
        return;
      }

      setStep('CREATE_ACCOUNT');
    }
    else if (step === 'SELECT_SEED_PHRASE') {
      setStep('CREATE_ACCOUNT');
    }
  }, [step, ableToSkipQuestionnaire]);

  const addAccount = async (keyringId?: string): Promise<void> => {
    const currentKeyringId = keyringId || wallet?.keyrings.find(isHDWalletKeyring)?.id;
    if (!currentKeyringId) {
      navigate(RoutePath.WebNotFound);
      return;
    }

    if (isAddingRef.current) {
      return;
    }
    isAddingRef.current = true;
    const succeed = await waitForRun<boolean>(async () => _addAccount(currentKeyringId))
      .finally(() => {
        isAddingRef.current = false;
      });
    if (succeed) {
      navigate(RoutePath.WebAccountAddedComplete);
    }
    else {
      navigate(RoutePath.WebNotFound);
    }
  };

  const _addAccount = async (keyringId: string): Promise<boolean> => {
    try {
      const { rejected, selected } = await walletService.mutateWallet<'no-keyring'>(async (latest) => {
        const hdWalletKeyring = latest.keyrings.find(
          keyring => keyring.id === keyringId && isHDWalletKeyring(keyring),
        );
        if (!hdWalletKeyring) {
          return { rejected: 'no-keyring' };
        }

        const index = latest.getNextAccountIndexBy(hdWalletKeyring);
        const hdPath = latest.getNextHDPathBy(hdWalletKeyring);
        const accountNumber = latest.getNextAccountNumberBy(hdWalletKeyring);
        const name = `Account ${accountNumber}`;

        const account = await SeedAccount.createBy(hdWalletKeyring, name, hdPath, index);
        latest.addAccount(account);
        return { selected: account };
      });
      if (rejected || !selected) {
        return false;
      }
      await changeCurrentAccount(selected);
      return true;
    }
    catch (error) {
      return false;
    }
  };

  return {
    indicatorInfo,
    step,
    keyringInfos,
    setStep,
    onClickGoBack,
    onClickNext,
    addAccount,
  };
};

export default useAccountAddScreen;
