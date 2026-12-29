import { AddressBookUnreadableError } from '@repositories/wallet';
import { act, renderHook, waitFor } from '@testing-library/react';

import { useAddressBookInput } from './use-address-book-input';

const mocks = vi.hoisted(() => {
  const getAddressBook = vi.fn();
  // Stable like the app's own, which the hook's effects depend on.
  return {
    getAddressBook,
    adena: { addressBookService: { getAddressBook }, chainRegistry: {} },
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
});
