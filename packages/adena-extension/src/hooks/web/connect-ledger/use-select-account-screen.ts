import useAppNavigate from '@hooks/use-app-navigate';
import { useChain } from '@hooks/use-chain';
import { useAdenaContext, useWalletContext } from '@hooks/use-context';
import useIndicatorStep, {
  UseIndicatorStepReturn,
} from '@hooks/wallet/broadcast-transaction/use-indicator-step';
import { pendingWalletStore } from '@services/wallet/pending-wallet-store';
import { useQuery } from '@tanstack/react-query';
import { RoutePath } from '@types';
import {
  Account,
  AdenaLedgerConnector,
  AdenaWallet,
  deserializeAccount,
  LedgerAccount,
  LedgerKeyring,
} from 'adena-module';
import { useEffect, useState } from 'react';

export type AccountInfoType = {
  index: number;
  address: string;
  hdPath: number;
  accountIndex?: number;
  changeIndex?: number;
  stored: boolean;
  selected: boolean;
};

export type useSelectAccountScreenReturn = {
  indicatorInfo: UseIndicatorStepReturn;
  loadPath: boolean;
  accountInfos: AccountInfoType[];
  selectAccountAddresses: Array<string>;
  onClickSelectButton: (address: string) => void;
  onClickLoadMore: () => Promise<void>;
  deriveAddressByPath: (account: number, change: number, addressIndex: number) => Promise<string>;
  submitSelectedAccounts: (
    derivationPath: { account: number; change: number; addressIndex: number } | null,
  ) => Promise<void>;
  storedAddresses: string[];
};

const useSelectAccountScreen = (): useSelectAccountScreenReturn => {
  const { wallet, updateWallet } = useWalletContext();
  const { accountService } = useAdenaContext();
  const chain = useChain();
  const { params, navigate } = useAppNavigate<RoutePath.WebConnectLedgerSelectAccount>();
  const [selectAccountAddresses, setSelectAccountAddresses] = useState<Array<string>>([]);
  const [lastPath, setLastPath] = useState(-1);
  const [loadPath, setLoadPath] = useState(false);
  const [accounts, setAccounts] = useState<LedgerAccount[]>([]);
  const LEDGER_ACCOUNT_LOAD_SIZE = 5;
  const walletAccounts = wallet?.accounts ?? [];
  const addressPrefix = chain.bech32Prefix;
  const [accountInfos, setAccountInfos] = useState<AccountInfoType[]>([]);
  const indicatorInfo = useIndicatorStep({
    stepMap: {
      SELECT: 2,
    },
    currentState: 'SELECT',
  });
  const { data: walletAddressList = [] } = useQuery({
    queryKey: ['walletAddressList', walletAccounts],

    queryFn: async () =>
      Promise.all(walletAccounts.map(async account => await account.getAddress(addressPrefix))),
  });

  useEffect(() => {
    if (Array.isArray(params.accounts)) {
      initAccounts(params.accounts.map(deserializeAccount) as LedgerAccount[]);
    }
  }, []);

  const initAccounts = async (accounts: Array<LedgerAccount>): Promise<void> => {
    const lastPath = accounts.map(account => account.toData().hdPath ?? 0).reverse()[0];
    setLastPath(lastPath);
    setAccounts(accounts);
  };

  const onClickSelectButton = (address: string): void => {
    if (selectAccountAddresses.includes(address)) {
      setSelectAccountAddresses(
        selectAccountAddresses.filter(selectAddress => selectAddress !== address),
      );
      return;
    }
    setSelectAccountAddresses([...selectAccountAddresses, address]);
  };

  const onClickLoadMore = async (): Promise<void> => {
    setLoadPath(true);
    const accountPaths = Array.from(
      { length: LEDGER_ACCOUNT_LOAD_SIZE },
      (_, index) => index + lastPath + 1,
    );
    const transport = await AdenaLedgerConnector.openConnected();
    if (!transport) {
      setLoadPath(false);
      return;
    }
    const ledgerConnector = AdenaLedgerConnector.fromTransport(transport);
    const keyring = await LedgerKeyring.fromLedger(ledgerConnector);
    const ledgerAccounts = [];
    for (const hdPath of accountPaths) {
      const ledgerAccount = await LedgerAccount.createBy(keyring, `Ledger ${hdPath + 1}`, hdPath);
      ledgerAccounts.push(ledgerAccount);
    }
    await initAccounts([...accounts, ...ledgerAccounts]);
    await transport.close();
    setLoadPath(false);
  };

  // Derives the address for an exact path via the device, for the live preview.
  const deriveAddressByPath = async (
    account: number,
    change: number,
    addressIndex: number,
  ): Promise<string> => {
    const transport = await AdenaLedgerConnector.openConnected();
    if (!transport) {
      return '';
    }
    try {
      const keyring = await LedgerKeyring.fromLedger(AdenaLedgerConnector.fromTransport(transport));
      const ledgerAccount = await LedgerAccount.createBy(keyring, 'Ledger', {
        account,
        change,
        addressIndex,
      });
      return await ledgerAccount.getAddress(addressPrefix);
    }
    catch {
      return '';
    }
    finally {
      await transport.close();
    }
  };

  // Adds the checkbox-selected accounts plus the optional derivation-path account,
  // deduplicated by address and ordered by (account', change, addressIndex). All
  // added accounts share a single keyring so account.keyringId stays resolvable.
  const submitSelectedAccounts = async (
    derivationPath: { account: number; change: number; addressIndex: number } | null,
  ): Promise<void> => {
    const selected: LedgerAccount[] = [];
    for (const account of accounts) {
      const address = await account.getAddress(addressPrefix);
      if (selectAccountAddresses.includes(address)) {
        selected.push(account);
      }
    }

    const transport = await AdenaLedgerConnector.openConnected();
    if (!transport) {
      return;
    }
    const keyring = await LedgerKeyring.fromLedger(AdenaLedgerConnector.fromTransport(transport));
    const candidates: LedgerAccount[] = [...selected];
    if (derivationPath) {
      candidates.push(
        await LedgerAccount.createBy(
          keyring,
          `Ledger ${derivationPath.addressIndex + 1}`,
          derivationPath,
        ),
      );
    }
    await transport.close();

    if (candidates.length === 0) {
      return;
    }

    const withAddress = await Promise.all(
      candidates.map(async account => ({
        account,
        address: await account.getAddress(addressPrefix),
      })),
    );
    withAddress.sort(
      (a, b) =>
        a.account.accountIndex - b.account.accountIndex
        || a.account.changeIndex - b.account.changeIndex
        || a.account.hdPath - b.account.hdPath,
    );

    // Skip addresses already registered in the wallet (defense in depth against a
    // stale UI selection/path), then dedup while preserving the sorted order. Each
    // account's data is rebuilt under the single keyring id.
    const storedAddresses = await Promise.all(
      (wallet?.accounts ?? []).map(account => account.getAddress(addressPrefix)),
    );
    const seen = new Set<string>(storedAddresses);
    const orderedData = [];
    for (const { account, address } of withAddress) {
      if (seen.has(address)) {
        continue;
      }
      seen.add(address);
      orderedData.push({ ...account.toData(), keyringId: keyring.id });
    }

    if (orderedData.length === 0) {
      return;
    }

    if (wallet) {
      const cloneWallet = wallet.clone();
      cloneWallet.addKeyring(keyring);
      // Continue the wallet's Ledger numbering so names/indices stay unique
      // regardless of each account's derivation path.
      let nextIndex = cloneWallet.lastLedgerAccountIndex;
      let currentAccount = null;
      orderedData.forEach((data) => {
        nextIndex += 1;
        const account = LedgerAccount.fromData({
          ...data,
          index: nextIndex,
          name: `Ledger ${nextIndex}`,
        });
        cloneWallet.addAccount(account);
        currentAccount = account;
      });
      await updateWallet(cloneWallet);
      // Switching after the save keeps the current account off an unsaved one.
      if (currentAccount) {
        await accountService.changeCurrentAccount(currentAccount);
      }
      navigate(RoutePath.WebAccountAddedComplete);
    }
    else {
      const namedAccounts = orderedData.map((data, index) => ({
        ...data,
        index: index + 1,
        name: `Ledger ${index + 1}`,
      }));
      const newWallet = new AdenaWallet({
        accounts: namedAccounts,
        keyrings: [keyring.toData()],
        currentAccountId: namedAccounts[0]?.id,
      });
      pendingWalletStore.set(newWallet);
      navigate(RoutePath.WebCreatePassword);
    }
  };

  const mapAccountInfo = async (account: Account, index: number): Promise<AccountInfoType> => {
    const address = await account.getAddress(addressPrefix);
    const data = account.toData();
    const hdPath = data.hdPath ?? 0;
    const stored = walletAddressList.includes(address);
    const selected = selectAccountAddresses.includes(address);
    return {
      index,
      address,
      hdPath,
      accountIndex: data.accountIndex,
      changeIndex: data.changeIndex,
      stored,
      selected,
    };
  };

  useEffect(() => {
    Promise.all(accounts.map(mapAccountInfo)).then(setAccountInfos);
  }, [accounts, selectAccountAddresses, walletAddressList]);

  return {
    indicatorInfo,
    loadPath,
    accountInfos,
    selectAccountAddresses,
    onClickSelectButton,
    onClickLoadMore,
    deriveAddressByPath,
    submitSelectedAccounts,
    storedAddresses: walletAddressList,
  };
};

export default useSelectAccountScreen;
