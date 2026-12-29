import { AddressBookItem, AddressBookUnreadableError } from '@repositories/wallet';
import { WalletState } from '@states';
import { useAtom } from 'jotai';

import { useAdenaContext } from './use-context';
import { useCurrentAccount } from './use-current-account';

export type UseAddressBookReturn = {
  addressBook: AddressBookItem[];
  loading: boolean;
  initAddressBook: () => Promise<boolean>;
  addAddressBookItem: (name: string, address: string) => Promise<boolean>;
  editAddressBookItem: (id: string, name: string, address: string) => Promise<boolean>;
  removeAddressBookItem: (id: string) => Promise<boolean>;
};

export const useAddressBook = (): UseAddressBookReturn => {
  const { addressBookService } = useAdenaContext();
  const { currentAccount } = useCurrentAccount();
  const [addressBook, setAddressBook] = useAtom(WalletState.addressBook);

  const addAddressBookItem = async (name: string, address: string): Promise<boolean> => {
    return _update(() =>
      addressBookService
        .addAddressBookItem({ name, address })
        .then(() => true)
        .catch(() => false),
    );
  };

  const editAddressBookItem = async (
    id: string,
    name: string,
    address: string,
  ): Promise<boolean> => {
    return _update(() =>
      addressBookService
        .updateAddressBookItemById({
          id,
          name,
          address,
        })
        .then(() => true)
        .catch(() => false),
    );
  };

  const removeAddressBookItem = async (id: string): Promise<boolean> => {
    return _update(() =>
      addressBookService
        .removeAddressBookItemByAccountId(currentAccount?.id || '', id)
        .then(() => true)
        .catch(() => false),
    );
  };

  const initAddressBook = async (): Promise<boolean> => {
    return _update();
  };

  const _update = async (callback?: () => Promise<boolean>): Promise<boolean> => {
    setAddressBook(prev => ({
      ...prev,
      loading: true,
    }));
    const result = callback ? await callback() : true;
    // A book that does not open lists nothing; adding to it starts a new one.
    const addressBookItems = await addressBookService.getAddressBook().catch((error) => {
      console.warn(error);
      return error instanceof AddressBookUnreadableError ? [] : null;
    });
    setAddressBook(prev => ({
      init: true,
      loading: false,
      items: addressBookItems ?? prev.items,
    }));
    return result;
  };

  return {
    addressBook: addressBook.items,
    loading: addressBook.loading,
    initAddressBook,
    addAddressBookItem,
    editAddressBookItem,
    removeAddressBookItem,
  };
};
