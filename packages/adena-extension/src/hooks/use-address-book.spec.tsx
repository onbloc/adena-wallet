import { useAdenaContext } from '@hooks/use-context';
import { AddressBookUnreadableError } from '@repositories/wallet';
import { act, renderHook } from '@testing-library/react';
import { Provider } from 'jotai';
import type { JSX } from 'react';
import React, { PropsWithChildren } from 'react';
import type { Mock } from 'vitest';

import { useAddressBook } from './use-address-book';

vi.mock('@hooks/use-context', () => ({ useAdenaContext: vi.fn() }));
vi.mock('@hooks/use-current-account', () => ({ useCurrentAccount: (): unknown => ({ currentAccount: { id: 'a1' } }) }));

const ITEM = { id: 'x', name: 'alice', address: 'g1alice', createdAt: '1' };

const wrapper = ({ children }: PropsWithChildren): JSX.Element => <Provider>{children}</Provider>;

describe('useAddressBook', () => {
  const service = {
    getAddressBook: vi.fn(),
    addAddressBookItem: vi.fn(),
    updateAddressBookItemById: vi.fn(),
    removeAddressBookItemByAccountId: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    (useAdenaContext as Mock).mockReturnValue({ addressBookService: service });
  });

  it('stops loading and lists nothing when the stored book does not open', async () => {
    service.getAddressBook.mockRejectedValue(new AddressBookUnreadableError('key'));
    const { result } = renderHook(() => useAddressBook(), { wrapper });
    await act(() => result.current.initAddressBook());
    expect(result.current.loading).toBe(false);
    expect(result.current.addressBook).toEqual([]);
  });

  it('keeps what it listed when a read fails for another reason', async () => {
    service.getAddressBook.mockResolvedValueOnce([ITEM]).mockRejectedValue(new Error('locked'));
    const { result } = renderHook(() => useAddressBook(), { wrapper });
    await act(() => result.current.initAddressBook());
    await act(() => result.current.initAddressBook());
    expect(result.current.loading).toBe(false);
    expect(result.current.addressBook).toEqual([ITEM]);
  });

  it('reports a failed save and stops loading', async () => {
    service.addAddressBookItem.mockRejectedValue(new AddressBookUnreadableError('format'));
    service.getAddressBook.mockRejectedValue(new AddressBookUnreadableError('format'));
    const { result } = renderHook(() => useAddressBook(), { wrapper });
    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.addAddressBookItem('bob', 'g1bob');
    });
    expect(saved).toBe(false);
    expect(result.current.loading).toBe(false);
  });
});
