import { AddressBookUnreadableError } from '@repositories/wallet';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useEffect } from 'react';

import { useAddressBookInput } from './use-address-book-input';

const mocks = vi.hoisted(() => {
  const getAddressBook = vi.fn();
  // Stable like the app's own, which the hook's effects depend on.
  return {
    getAddressBook,
    adena: { addressBookService: { getAddressBook }, chainRegistry: { listChains: (): unknown[] => [] } },
    wallet: {
      wallet: {
        accounts: [
          { id: 'a1', name: 'Account 1', type: 'HD_WALLET', getAddress: async (): Promise<string> => 'g1mine' },
          { id: 'a2', name: 'Account 2', type: 'HD_WALLET', getAddress: async (): Promise<string> => 'g1other' },
        ],
      },
    },
    account: { currentAccount: null, getCurrentAddress: async (): Promise<string> => 'g1mine' },
    chain: { bech32Prefix: 'g' },
    names: { accountNames: {} },
  };
});

vi.mock('./use-context', () => ({
  useAdenaContext: (): unknown => mocks.adena,
  useWalletContext: (): unknown => mocks.wallet,
}));
vi.mock('./use-current-account', () => ({ useCurrentAccount: (): unknown => mocks.account }));
vi.mock('./use-chain', () => ({ useChain: (): unknown => mocks.chain }));
vi.mock('./use-account-name', () => ({ useAccountName: (): unknown => mocks.names }));

describe('useAddressBookInput', () => {
  it('still offers own accounts and takes a typed address when the address book does not open', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mocks.getAddressBook.mockRejectedValue(new AddressBookUnreadableError('key'));
    const { result } = renderHook(() => useAddressBookInput());

    await act(() => result.current.updateAddressBook());
    await waitFor(() => expect(result.current.addressBookInfos.map(info => info.addressBookId)).toEqual(['a2']));

    act(() => result.current.onChangeAddress('g1typed'));
    expect(result.current.resultAddress).toBe('g1typed');
  });

  it.each([
    ['no longer opens', new AddressBookUnreadableError('key'), ['a2']],
    ['cannot be read for now', new Error('locked'), ['a2', 'c1']],
  ])('offers the contacts read before only while the book %s', async (_, error, offered) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mocks.getAddressBook
      .mockResolvedValueOnce([{ id: 'c1', name: 'alice', address: 'g1alice', createdAt: '1' }])
      .mockRejectedValue(error);
    const { result } = renderHook(() => useAddressBookInput());

    await act(() => result.current.updateAddressBook());
    await waitFor(() => expect(result.current.addressBookInfos.map(info => info.addressBookId)).toEqual(['a2', 'c1']));
    await act(() => result.current.updateAddressBook());
    await waitFor(() => expect(result.current.addressBookInfos.map(info => info.addressBookId)).toEqual(offered));

    await act(() => result.current.onClickAddressBook('c1'));
    expect(result.current.selected).toBe(offered.includes('c1'));
  });

  describe('a selected contact', () => {
    const CONTACT = { id: 'c1', name: 'alice', address: 'g1alice', createdAt: '1' };
    const OWN = { id: 'a2', name: 'Account 2', address: 'g1other', createdAt: '1' };
    const LOCKED = new Error('locked');
    const UNREADABLE = new AddressBookUnreadableError('key');

    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      mocks.getAddressBook.mockReset();
    });

    /** Like both transfer forms: the read starts at mount, then the selection kept in the history is put back. */
    const useForm = (restored: typeof CONTACT | null): ReturnType<typeof useAddressBookInput> => {
      const input = useAddressBookInput();
      useEffect(() => {
        input.updateAddressBook();
      }, []);
      useEffect(() => {
        if (restored) {
          input.setSelected(true);
          input.setSelectedAddressBook(restored);
        }
      }, []);
      return input;
    };

    it.each([
      ['a contact of a book that no longer opens is dropped', CONTACT, UNREADABLE, ''],
      ['an own account stays', OWN, UNREADABLE, 'g1other'],
      ['a contact stays on a passing failure', CONTACT, LOCKED, 'g1alice'],
    ])('restored while the book is read: %s', async (_, restored, error, result) => {
      let fail: (reason: Error) => void = () => undefined;
      mocks.getAddressBook.mockReturnValue(new Promise((_resolve, reject) => {
        fail = reject;
      }));
      const { result: form } = renderHook(() => useForm(restored));
      expect(form.current.resultAddress).toBe(restored.address);

      await act(async () => fail(error));
      await waitFor(() => expect(form.current.resultAddress).toBe(result));
      expect(form.current.selected).toBe(result !== '');
    });

    it('drops a contact restored after the book was found not to open', async () => {
      mocks.getAddressBook.mockRejectedValue(UNREADABLE);
      const { result: form } = renderHook(() => useForm(null));
      await act(async () => undefined);
      expect(mocks.getAddressBook).toHaveBeenCalledTimes(1);

      act(() => {
        form.current.setSelected(true);
        form.current.setSelectedAddressBook(CONTACT);
      });
      await waitFor(() => expect(form.current.selected).toBe(false));
      expect(form.current.resultAddress).toBe('');
      expect(form.current.selectedAddressBook).toBeNull();
      expect(form.current.validateAddressBookInput()).toBe(false);
    });

    it('drops a contact picked from the list once a refresh finds the book does not open', async () => {
      mocks.getAddressBook.mockResolvedValueOnce([CONTACT]).mockRejectedValue(UNREADABLE);
      const { result: form } = renderHook(() => useAddressBookInput());
      await act(() => form.current.updateAddressBook());
      await act(() => form.current.onClickAddressBook('c1'));
      expect(form.current.resultAddress).toBe('g1alice');

      await act(() => form.current.updateAddressBook());
      await waitFor(() => expect(form.current.resultAddress).toBe(''));
    });

    it('keeps a typed address when the book does not open', async () => {
      mocks.getAddressBook.mockRejectedValue(UNREADABLE);
      const { result: form } = renderHook(() => useAddressBookInput());
      act(() => form.current.onChangeAddress('g1typed'));
      await act(() => form.current.updateAddressBook());
      expect(form.current.resultAddress).toBe('g1typed');
    });

    it('offers a contact again once the book opens', async () => {
      mocks.getAddressBook.mockRejectedValueOnce(UNREADABLE).mockResolvedValue([CONTACT]);
      const { result: form } = renderHook(() => useAddressBookInput());
      await act(() => form.current.updateAddressBook());
      await act(() => form.current.updateAddressBook());
      await act(() => form.current.onClickAddressBook('c1'));
      expect(form.current.resultAddress).toBe('g1alice');
    });
  });
});
