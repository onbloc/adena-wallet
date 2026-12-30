import { waitForRun } from '@common/utils/timeout-utils';
import useAppNavigate from '@hooks/use-app-navigate';
import { useChain } from '@hooks/use-chain';
import { useAdenaContext } from '@hooks/use-context';
import { useCurrentAccount } from '@hooks/use-current-account';
import { useWallet } from '@hooks/use-wallet';
import useIndicatorStep, {
  UseIndicatorStepReturn,
} from '@hooks/wallet/broadcast-transaction/use-indicator-step';
import { WALLET_REPLACED_MESSAGE } from '@services/wallet/wallet';
import { ImportWalletType, RoutePath } from '@types';
import {
  Account,
  AdenaWallet,
  arrayContentEquals,
  HDWalletKeyring,
  isAirgapAccount,
  isHDWalletKeyring,
  Keyring,
  mnemonicToEntropy,
  PrivateKeyKeyring,
  SeedAccount,
  SingleAccount,
  Wallet,
} from 'adena-module';
import { useCallback, useMemo, useRef, useState } from 'react';

import useQuestionnaire from './use-questionnaire';

// As the derivation path says it.
const ACCOUNT_EXISTS_MESSAGE = 'Account already exists';
const IMPORT_FAILED_MESSAGE = 'Failed to import the account.';

export type UseAccountImportReturn = {
  indicatorInfo: UseIndicatorStepReturn;
  isValidForm: boolean;
  isLoadingAccounts: boolean;
  storedAccounts: Account[];
  loadedAccounts: Account[];
  loadAccounts: () => Promise<void>;
  deriveAddressByPath: (account: number, change: number, addressIndex: number) => Promise<string>;
  submitSelectedAccounts: (
    derivationPath: { account: number; change: number; addressIndex: number } | null,
  ) => Promise<void>;
  selectedAddresses: string[];
  selectAccount: (address: string) => void;
  errMsg: string;
  inputValue: string;
  updateInputValue: (inputValue: string) => void;
  inputType: ImportWalletType;
  setInputType: (inputType: ImportWalletType) => void;
  step: AccountImportStateType;
  setStep: React.Dispatch<React.SetStateAction<AccountImportStateType>>;
  accountImportStepNo:
    | {
      INIT: number;
      SET_MNEMONIC: number;
      LOADING: number;
    }
    | {
      INIT: number;
      SET_MNEMONIC: number;
      LOADING: number;
      SELECT_ACCOUNT: number;
    };
  stepLength: number;
  onClickGoBack: () => void;
  onClickNext: () => void;
};

export type AccountImportStateType = 'INIT' | 'SET_MNEMONIC' | 'LOADING' | 'SELECT_ACCOUNT';

const useAccountImportScreen = ({ wallet }: { wallet: Wallet }): UseAccountImportReturn => {
  const { navigate, params } = useAppNavigate<RoutePath.WebAccountImport>();
  const { ableToSkipQuestionnaire } = useQuestionnaire();
  const { walletService } = useAdenaContext();
  const isImportingRef = useRef(false);
  const { showCurrentAccount } = useCurrentAccount();
  const { hasHDWallet } = useWallet();
  const chain = useChain();

  const [inputType, setInputType] = useState<ImportWalletType>('12seeds');
  const [step, setStep] = useState<AccountImportStateType>(
    params?.doneQuestionnaire ? 'SET_MNEMONIC' : 'INIT',
  );
  const [selectedAddresses, setSelectedAddresses] = useState<string[]>([]);
  const [loadedAccounts, setLoadedAccounts] = useState<Account[]>([]);
  const [isLoadingAccounts, setIsLoadingAccounts] = useState<boolean>(false);
  const [generatedKeyring, setGeneratedKeyring] = useState<Keyring | null>(null);

  const [inputValue, setInputValue] = useState('');
  const [errMsg, setErrMsg] = useState('');

  const stepLength = ableToSkipQuestionnaire ? 3 : 4;
  const accountImportStepNo = {
    INIT: 0,
    SET_MNEMONIC: ableToSkipQuestionnaire ? 1 : 2,
    LOADING: ableToSkipQuestionnaire ? 1 : 2,
  };

  const accountImportStepNoOfMultiHDWallet = {
    INIT: 0,
    SET_MNEMONIC: ableToSkipQuestionnaire ? 1 : 2,
    LOADING: ableToSkipQuestionnaire ? 1 : 2,
    SELECT_ACCOUNT: ableToSkipQuestionnaire ? 2 : 3,
  };

  const indicatorInfo = useIndicatorStep<string>({
    stepMap: hasHDWallet ? accountImportStepNoOfMultiHDWallet : accountImportStepNo,
    currentState: step,
    hasQuestionnaire: true,
  });

  const isValidForm = useMemo(() => {
    return !!inputValue && !errMsg;
  }, [inputValue, errMsg]);

  const storedAccounts = useMemo(() => {
    return wallet.accounts;
  }, [wallet.accounts]);

  const updateInputValue = useCallback((inputValue: string) => {
    setErrMsg('');
    setInputValue(inputValue);
  }, []);

  const selectAccount = (selectedAddress: string): void => {
    if (selectedAddresses.includes(selectedAddress)) {
      setSelectedAddresses(prev => prev.filter(address => address !== selectedAddress));
      return;
    }
    setSelectedAddresses(prev => [...prev, selectedAddress]);
  };

  const makePrivateKeyAccountAndKeyring = useCallback(async (): Promise<{
    account: Account;
    keyring: Keyring;
  } | null> => {
    setErrMsg('');
    if (!inputValue) {
      return null;
    }

    const keyring = await PrivateKeyKeyring.fromPrivateKeyStr(inputValue).catch(() => null);
    if (keyring === null) {
      setErrMsg('Invalid private key');
      return null;
    }

    const account = await SingleAccount.createBy(keyring, wallet.nextAccountName);
    const address = await account.getAddress(chain.bech32Prefix);
    const checkAccounts = wallet.accounts.filter(account => !isAirgapAccount(account));
    const storedAddresses = await Promise.all(
      checkAccounts.map(account => account.getAddress(chain.bech32Prefix)),
    );
    const existAddress = storedAddresses.includes(address);
    if (existAddress) {
      setErrMsg('Private key already registered');
      return null;
    }
    return { account, keyring };
  }, [wallet, inputValue]);

  const onClickGoBack = useCallback(() => {
    switch (step) {
      case 'INIT':
        navigate(RoutePath.WebAdvancedOption);
        break;
      case 'SET_MNEMONIC':
        setStep('INIT');
        break;
      case 'SELECT_ACCOUNT':
        setStep('SET_MNEMONIC');
        break;
      default:
        break;
    }
  }, [step]);

  const onClickNext = useCallback(async () => {
    if (step === 'INIT') {
      setErrMsg('');
      if (ableToSkipQuestionnaire) {
        setStep('SET_MNEMONIC');
      }
      else {
        navigate(RoutePath.WebQuestionnaire, {
          state: {
            callbackPath: RoutePath.WebAccountImport,
          },
        });
      }
    }
    else if (step === 'SET_MNEMONIC') {
      if (inputType === 'pKey') {
        if (isImportingRef.current) {
          return;
        }
        isImportingRef.current = true;
        try {
          await importPrivateKey();
        }
        finally {
          isImportingRef.current = false;
        }
        return;
      }
      else {
        const keyring = await HDWalletKeyring.fromMnemonic(inputValue).catch(() => null);
        if (!keyring) {
          setErrMsg('Invalid seed phrase');
          return;
        }

        setStep('LOADING');
        await waitForRun(async () => {
          setGeneratedKeyring(keyring);
          await loadAccountsByKeyring(keyring);
        }).then(() => {
          setStep('SELECT_ACCOUNT');
        });
      }
    }
  }, [
    step,
    wallet,
    inputType,
    inputValue,
    selectedAddresses,
    loadedAccounts,
    ableToSkipQuestionnaire,
    makePrivateKeyAccountAndKeyring,
  ]);

  // Stays on the input with the reason when nothing was saved.
  const showImportFailure = (message: string): void => {
    setStep('SET_MNEMONIC');
    setErrMsg(message);
  };

  const importPrivateKey = async (): Promise<void> => {
    const result = await makePrivateKeyAccountAndKeyring();
    if (!result) {
      return;
    }
    setStep('LOADING');

    const failure = await waitForRun(async () => savePrivateKeyAccount(result.account, result.keyring))
      .catch(() => IMPORT_FAILED_MESSAGE);
    if (failure) {
      showImportFailure(failure);
      return;
    }
    setInputValue('');
    navigate(RoutePath.WebAccountAddedComplete);
  };

  /** Returns why the account was not saved, or an empty string. */
  const savePrivateKeyAccount = async (account: Account, keyring: Keyring): Promise<string> => {
    const address = await account.getAddress(chain.bech32Prefix);
    const { rejected, selected } = await walletService.mutateWallet<'duplicate'>(async (latest) => {
      const storedAddresses = await Promise.all(
        latest.accounts
          .filter(stored => !isAirgapAccount(stored))
          .map(stored => stored.getAddress(chain.bech32Prefix)),
      );
      if (storedAddresses.includes(address)) {
        return { rejected: 'duplicate' };
      }
      addAccountWith(latest, keyring, account);
      return { selected: account };
    });
    if (rejected) {
      return rejected === 'duplicate' ? 'Private key already registered' : WALLET_REPLACED_MESSAGE;
    }
    if (selected) {
      showCurrentAccount(selected);
    }
    return '';
  };

  const loadAccounts = async (): Promise<void> => {
    if (!generatedKeyring) {
      return;
    }
    await loadAccountsByKeyring(generatedKeyring);
  };

  const loadAccountsByKeyring = async (keyring: Keyring): Promise<void> => {
    setIsLoadingAccounts(true);
    const filteredAccounts = loadedAccounts.filter(account => account.keyringId === keyring.id);
    await waitForRun(async () => {
      const startIndex = filteredAccounts.length;
      const range = Array.from({ length: 5 }, (_, index) => index + startIndex);

      const accounts: Account[] = [];
      for (const addressIndex of range) {
        const account = await SeedAccount.createBy(keyring, 'Account', addressIndex, addressIndex);
        accounts.push(account);
      }

      return accounts;
    }).then((accounts) => {
      const currentAccounts = [...filteredAccounts, ...accounts];
      setIsLoadingAccounts(false);
      setLoadedAccounts(currentAccounts);
    });
  };

  // Derives the address for an exact path, used for the "Address" preview in the
  // Set Derivation Path editor.
  const deriveAddressByPath = async (
    account: number,
    change: number,
    addressIndex: number,
  ): Promise<string> => {
    if (!generatedKeyring || !isHDWalletKeyring(generatedKeyring)) {
      return '';
    }
    const seedAccount = await SeedAccount.createBy(
      generatedKeyring,
      'Account',
      { account, change, addressIndex },
      addressIndex,
    );
    return seedAccount.getAddress(chain.bech32Prefix);
  };

  const addAccountWith = (wallet: AdenaWallet, keyring: Keyring, account: Account): void => {
    const index = wallet.getNextAccountIndexBy(keyring);
    const accountNumber = wallet.getNextAccountNumberBy(keyring);
    const name = `Account ${accountNumber}`;

    account.index = index;
    account.name = name;
    account.keyringId = keyring.id;

    wallet.addAccount(account);
    wallet.addKeyring(keyring);
  };

  // Adds the checkbox-selected accounts plus the optional derivation-path account,
  // deduplicated by address and ordered by (account', change, addressIndex).
  const submitSelectedAccounts = async (
    derivationPath: { account: number; change: number; addressIndex: number } | null,
  ): Promise<void> => {
    const entropy = mnemonicToEntropy(inputValue);
    const newKeyring = await HDWalletKeyring.fromMnemonic(inputValue);

    const candidates: SeedAccount[] = [];
    for (const account of loadedAccounts) {
      if (!(account instanceof SeedAccount)) {
        continue;
      }
      const address = await account.getAddress(chain.bech32Prefix);
      if (selectedAddresses.includes(address)) {
        candidates.push(account);
      }
    }
    if (derivationPath) {
      candidates.push(
        await SeedAccount.createBy(newKeyring, 'Account', derivationPath, derivationPath.addressIndex),
      );
    }

    const withAddress = await Promise.all(
      candidates.map(async account => ({
        account,
        address: await account.getAddress(chain.bech32Prefix),
      })),
    );
    withAddress.sort(
      (a, b) =>
        a.account.accountIndex - b.account.accountIndex
        || a.account.changeIndex - b.account.changeIndex
        || a.account.hdPath - b.account.hdPath,
    );

    try {
      const { rejected, selected } = await walletService.mutateWallet<'nothing-new'>(async (latest) => {
        const keyring = latest.keyrings
          .filter(isHDWalletKeyring)
          .find(stored => arrayContentEquals(stored.mnemonicEntropy, entropy)) ?? newKeyring;

        // Addresses already registered — never add a duplicate even if a stale
        // selection or path slips through the UI guard.
        const seen = new Set<string>(
          await Promise.all(latest.accounts.map(account => account.getAddress(chain.bech32Prefix))),
        );
        let last: Account | undefined;
        for (const { account, address } of withAddress) {
          if (seen.has(address)) {
            continue;
          }
          seen.add(address);
          addAccountWith(latest, keyring, account);
          last = account;
        }
        return last ? { selected: last } : { rejected: 'nothing-new' };
      });

      if (rejected === 'wallet-replaced') {
        showImportFailure(WALLET_REPLACED_MESSAGE);
        return;
      }
      // Another window added them all.
      if (rejected === 'nothing-new') {
        setSelectedAddresses([]);
        showImportFailure(ACCOUNT_EXISTS_MESSAGE);
        return;
      }
      if (!selected) {
        return;
      }
      showCurrentAccount(selected);
    }
    catch (error) {
      console.error(error);
      showImportFailure(IMPORT_FAILED_MESSAGE);
      return;
    }
    setInputValue('');
    navigate(RoutePath.WebAccountAddedComplete);
  };

  return {
    indicatorInfo,
    isValidForm,
    isLoadingAccounts,
    errMsg,
    inputValue,
    storedAccounts,
    updateInputValue,
    inputType,
    setInputType,
    step,
    setStep,
    accountImportStepNo,
    stepLength,
    selectedAddresses,
    selectAccount,
    loadedAccounts,
    loadAccounts,
    deriveAddressByPath,
    submitSelectedAccounts,
    onClickGoBack,
    onClickNext,
  };
};

export default useAccountImportScreen;
