import { getWalletFundingAddress } from '@common/utils/account-address';
import { inferChainGroup } from '@common/utils/address-chain';
import { formatAddress, formatNickname } from '@common/utils/client-utils';
import { AddressBookItem, AddressBookUnreadableError } from '@repositories/wallet';
import { isSessionAccount, validateCosmosAddress } from 'adena-module';
import { useCallback, useEffect, useState } from 'react';

import { useAccountName } from './use-account-name';
import { useChain } from './use-chain';
import { useAdenaContext, useWalletContext } from './use-context';
import { useCurrentAccount } from './use-current-account';

export type UseAddressBookInputHookReturn = {
  opened: boolean;
  hasError: boolean;
  errorMessage: string;
  selected: boolean;
  selectedAddressBook: AddressBookItem | null;
  selectedName: string;
  selectedDescription: string;
  address: string;
  addressBookInfos: {
    addressBookId: string;
    name: string;
    description: string;
  }[];
  resultAddress: string;
  setSelected: (selected: boolean) => void;
  setSelectedAddressBook: (selectedAddressBook: AddressBookItem | null) => void;
  setAddress: (address: string) => void;
  updateAddressBook: () => Promise<void>;
  onClickInputIcon: (selected: boolean) => void;
  onChangeAddress: (address: string) => void;
  onClickAddressBook: (addressBookId: string) => void;
  onCloseList: () => void;
  validateAddressBookInput: () => boolean;
  validateEqualAddress: () => Promise<boolean>;
};

export const useAddressBookInput = (chainGroup = 'gno'): UseAddressBookInputHookReturn => {
  const { addressBookService, chainRegistry } = useAdenaContext();
  const { wallet } = useWalletContext();
  const { currentAccount, getCurrentAddress } = useCurrentAccount();
  const chain = useChain(chainGroup);
  const addressPrefix = chain.bech32Prefix;
  const [opened, setOpened] = useState(false);
  const [selected, setSelected] = useState(false);
  const [selectedAddressBook, setSelectedAddressBook] = useState<AddressBookItem | null>(null);
  const [hasError, setHasError] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [address, setAddress] = useState('');
  const [addressBooks, setAddressBooks] = useState<AddressBookItem[]>([]);
  const { accountNames } = useAccountName();
  const [addressBookInfos, setAddressBookInfos] = useState<
    {
      addressBookId: string;
      name: string;
      description: string;
    }[]
  >([]);

  const [bookUnreadable, setBookUnreadable] = useState(false);

  // Without the book, own accounts and a typed address still work. Contacts of a book
  // that no longer opens are not offered; on a passing failure the last read stays.
  const updateAddressBook = async (): Promise<void> => {
    const read = await addressBookService.getAddressBook().then(
      items => ({ items, unreadable: false }),
      (error) => {
        console.warn(error);
        return error instanceof AddressBookUnreadableError ? { items: [], unreadable: true } : null;
      },
    );
    if (read) {
      setAddressBooks(read.items);
      setBookUnreadable(read.unreadable);
    }
  };

  // A selected contact of a book that no longer opens, also one restored after the read.
  // The wallet's own accounts stay selectable.
  const selectsLostContact = bookUnreadable && selected && selectedAddressBook !== null
    && !(wallet?.accounts ?? []).some(account => account.id === selectedAddressBook.id);

  useEffect(() => {
    if (selectsLostContact) {
      setSelected(false);
      setSelectedAddressBook(null);
      setAddress('');
    }
  }, [selectsLostContact]);

  const clearError = useCallback(() => {
    setHasError(false);
    setErrorMessage('Invalid address');
  }, []);

  const getAddressBookInfos = useCallback(async () => {
    const currentAccountInfos = [];
    const currentAddress = await getCurrentAddress(addressPrefix);
    for (const account of wallet?.accounts || []) {
      // Session addresses are wallet-internal and must never appear as a send
      // target: they hold no funds and any transfer to them would freeze.
      if (isSessionAccount(account)) {
        continue;
      }
      const address = await account.getAddress(addressPrefix);
      if (address !== currentAddress) {
        currentAccountInfos.push({
          addressBookId: account.id,
          name: formatNickname(accountNames[account.id] || account.name, 12),
          description: `(${formatAddress(address)})`,
        });
      }
    }
    const addressBookInfos = addressBooks
      .filter(addressBook => addressBook.address !== currentAddress)
      .filter(addressBook => inferChainGroup(addressBook.address, chainRegistry) === chainGroup)
      .map((addressBook) => {
        return {
          addressBookId: addressBook.id,
          name: formatNickname(addressBook.name, 12),
          description: `(${formatAddress(addressBook.address)})`,
        };
      });

    return [...currentAccountInfos, ...addressBookInfos];
  }, [addressBooks, wallet?.accounts, addressPrefix, chainGroup, accountNames]);

  const getSelectedAddressBookInfos = useCallback(() => {
    if (selectedAddressBook === null) {
      return {
        name: '',
        description: '',
      };
    }
    return {
      name: formatNickname(selectedAddressBook.name, 12),
      description: `(${formatAddress(selectedAddressBook.address)})`,
    };
  }, [selectedAddressBook]);

  const getResultAddress = useCallback(() => {
    if (selected) {
      return selectsLostContact ? '' : selectedAddressBook?.address ?? '';
    }
    return address;
  }, [selected, selectedAddressBook, address, selectsLostContact]);

  const onClickInputIcon = useCallback(
    (selected: boolean) => {
      if (selected === false) {
        setSelected(false);
        setAddress('');
        setSelectedAddressBook(null);
        setOpened(false);
      }
      else {
        setOpened(!opened);
      }
    },
    [opened],
  );

  const onCloseList = useCallback(() => setOpened(false), []);

  const onChangeAddress = useCallback(
    (address: string) => {
      const regex = /^[a-zA-Z0-9]*$/;
      if (!regex.test(address)) {
        return;
      }
      setAddress(address);
      if (hasError) {
        clearError();
      }
    },
    [hasError],
  );

  const onClickAddressBook = useCallback(
    async (addressBookId: string) => {
      const selectedAddressBook = addressBooks.find(
        addressBook => addressBook.id === addressBookId,
      );
      if (selectedAddressBook) {
        clearError();
        setOpened(false);
        setSelected(true);
        setSelectedAddressBook(selectedAddressBook);
        return;
      }
      const selectedAccount = wallet?.accounts.find(account => account.id === addressBookId);
      if (selectedAccount) {
        clearError();
        setOpened(false);
        setSelected(true);
        const address = await selectedAccount.getAddress(addressPrefix);
        setSelectedAddressBook({
          id: selectedAccount.id,
          name: accountNames[selectedAccount.id] || selectedAccount.name,
          address,
          createdAt: `${new Date().getTime()}`,
        });
        return;
      }
    },
    [addressBooks, wallet?.accounts, addressPrefix, accountNames],
  );

  const validateAddressBookInput = useCallback(() => {
    const address = getResultAddress();
    if (!validateCosmosAddress(address, addressPrefix)) {
      setHasError(true);
      setErrorMessage('Invalid Address');
      return false;
    }
    clearError();
    return true;
  }, [getResultAddress, addressPrefix]);

  const validateEqualAddress = useCallback(async () => {
    const address = getResultAddress();
    // SessionAccount must compare against the master address: from_address in
    // the actual transaction is master, not the session address, so the
    // "self-send" check makes sense only against master. For non-session
    // accounts this resolves to the regular derived address.
    const compareAddress = currentAccount
      ? await getWalletFundingAddress(currentAccount, addressPrefix)
      : await getCurrentAddress(addressPrefix);
    if (address === compareAddress) {
      setHasError(true);
      setErrorMessage('You can’t send GRC20 tokens to your own address');
      return false;
    }
    clearError();
    return true;
  }, [getResultAddress, addressPrefix, currentAccount]);

  useEffect(() => {
    getAddressBookInfos().then(setAddressBookInfos);
  }, [getAddressBookInfos]);

  return {
    opened,
    hasError,
    errorMessage,
    selected,
    selectedAddressBook,
    selectedName: getSelectedAddressBookInfos().name,
    selectedDescription: getSelectedAddressBookInfos().description,
    address,
    addressBookInfos,
    resultAddress: getResultAddress(),
    setSelected,
    setSelectedAddressBook,
    setAddress,
    updateAddressBook,
    onClickInputIcon,
    onChangeAddress,
    onClickAddressBook,
    onCloseList,
    validateAddressBookInput,
    validateEqualAddress,
  };
};
