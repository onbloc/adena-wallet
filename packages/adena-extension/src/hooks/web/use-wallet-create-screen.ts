import { stringFromBase64, stringToBase64 } from '@common/utils/encoding-util';
import useAppNavigate from '@hooks/use-app-navigate';
import { useAdenaContext, useWalletContext } from '@hooks/use-context';
import { useCurrentAccount } from '@hooks/use-current-account';
import useIndicatorStep, {
  UseIndicatorStepReturn,
} from '@hooks/wallet/broadcast-transaction/use-indicator-step';
import { pendingWalletStore } from '@services/wallet/pending-wallet-store';
import { RoutePath } from '@types';
import { AdenaWallet, HDWalletKeyring, SeedAccount } from 'adena-module';
import { useCallback, useMemo, useState } from 'react';

import useQuestionnaire from './use-questionnaire';

export type UseWalletCreateReturn = {
  seeds: string;
  step: WalletCreateStateType;
  indicatorInfo: UseIndicatorStepReturn;
  setStep: React.Dispatch<React.SetStateAction<WalletCreateStateType>>;
  onClickGoBack: () => void;
  onClickNext: () => void;
};

export type WalletCreateStateType = 'INIT' | 'GET_SEED_PHRASE' | 'VALIDATE_MNEMONIC';

const useWalletCreateScreen = (): UseWalletCreateReturn => {
  const { navigate, params } = useAppNavigate<RoutePath.WebWalletCreate>();
  const { ableToSkipQuestionnaire } = useQuestionnaire();
  const { wallet } = useWalletContext();
  const { walletService } = useAdenaContext();
  const { changeCurrentAccount } = useCurrentAccount();

  const [step, setStep] = useState<WalletCreateStateType>(
    params?.doneQuestionnaire ? 'GET_SEED_PHRASE' : 'INIT',
  );

  const walletCreateStepNo = {
    INIT: 0,
    GET_SEED_PHRASE: 1,
    VALIDATE_MNEMONIC: 2,
  };

  const indicatorInfo = useIndicatorStep<string>({
    stepMap: walletCreateStepNo,
    currentState: step,
    hasQuestionnaire: true,
  });

  const seeds = useMemo(() => {
    return stringToBase64(AdenaWallet.generateMnemonic(24));
  }, []);

  const addSeedPhraseAccount = async (): Promise<boolean> => {
    let rawSeeds = stringFromBase64(seeds);
    const keyring = await HDWalletKeyring.fromMnemonic(rawSeeds);
    rawSeeds = '';
    const account = await SeedAccount.createBy(keyring, 'Account', 0);
    const address = await account.getAddress('g');

    const { rejected, selected } = await walletService.mutateWallet<'duplicate'>(async (latest) => {
      // A second click brings the same seed phrase again.
      if (await latest.hasAddress(address)) {
        return { rejected: 'duplicate' };
      }
      account.index = latest.lastAccountIndex + 1;
      account.name = latest.nextAccountName;
      latest.addAccount(account);
      latest.addKeyring(keyring);
      return { selected: account };
    });
    if (selected && !rejected) {
      await changeCurrentAccount(selected);
    }
    return rejected !== 'wallet-replaced';
  };

  const onClickGoBack = useCallback(() => {
    if (step === 'INIT') {
      navigate(RoutePath.WebAdvancedOption);
    }
    else if (step === 'GET_SEED_PHRASE') {
      setStep('INIT');
    }
    else if (step === 'VALIDATE_MNEMONIC') {
      setStep('GET_SEED_PHRASE');
    }
  }, [step]);

  const onClickNext = useCallback(async () => {
    if (step === 'INIT') {
      if (ableToSkipQuestionnaire) {
        setStep('GET_SEED_PHRASE');
      }
      else {
        navigate(RoutePath.WebQuestionnaire, {
          state: {
            callbackPath: RoutePath.WebWalletCreate,
          },
        });
      }
    }
    else if (step === 'GET_SEED_PHRASE') {
      setStep('VALIDATE_MNEMONIC');
    }
    else if (step === 'VALIDATE_MNEMONIC') {
      if (wallet) {
        const succeed = await addSeedPhraseAccount().catch((e) => {
          console.error(e);
          return false;
        });
        navigate(succeed ? RoutePath.WebAccountAddedComplete : RoutePath.WebNotFound);
      }
      else {
        let rawSeeds = stringFromBase64(seeds);
        const createdWallet = await AdenaWallet.createByMnemonic(rawSeeds);
        rawSeeds = '';

        pendingWalletStore.set(createdWallet);
        navigate(RoutePath.WebCreatePassword);
      }
    }
  }, [step, ableToSkipQuestionnaire, wallet, indicatorInfo]);

  return {
    seeds,
    step,
    indicatorInfo,
    setStep,
    onClickGoBack,
    onClickNext,
  };
};

export default useWalletCreateScreen;
