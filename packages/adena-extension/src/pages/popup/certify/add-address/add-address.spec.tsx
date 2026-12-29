import theme from '@styles/theme';
import { act, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import AddAddress from './index';

const mocks = vi.hoisted(() => ({
  goBack: vi.fn(),
  params: {} as Record<string, unknown>,
  add: vi.fn(),
  edit: vi.fn(),
  remove: vi.fn(),
  // Stable like the app's own, which effects depend on.
  context: {
    adena: { chainRegistry: { listChains: (): unknown[] => [{ bech32Prefix: 'g' }] } },
    wallet: { wallet: { accounts: [] } },
  },
}));

vi.mock('@hooks/use-app-navigate', () => ({ default: (): unknown => ({ params: mocks.params, goBack: mocks.goBack }) }));
vi.mock('@hooks/use-context', () => ({
  useAdenaContext: (): unknown => mocks.context.adena,
  useWalletContext: (): unknown => mocks.context.wallet,
}));
vi.mock('@hooks/use-chain', () => ({ useChain: (): unknown => ({ bech32Prefix: 'g' }) }));
vi.mock('@hooks/use-address-book', () => ({
  useAddressBook: (): unknown => ({
    addAddressBookItem: mocks.add,
    editAddressBookItem: mocks.edit,
    removeAddressBookItem: mocks.remove,
  }),
}));
vi.mock('@common/utils/address-chain', () => ({ inferChainGroup: (): string => 'gno' }));
vi.mock('@components/atoms/chain-dropdown', () => ({
  ChainDropdown: (): null => null,
  chainOptionsFromRegistry: (): unknown[] => [],
}));
vi.mock('@services/index', () => ({
  validateAlreadyAddress: vi.fn(),
  validateAlreadyAddressByAccounts: vi.fn(async () => true),
  validateAlreadyName: vi.fn(),
  validateInvalidAddress: vi.fn(),
}));

const MESSAGE = 'Could not update the address book';
const ITEM = { id: 'x', name: 'alice', address: 'g1alice', createdAt: '1' };

const show = (): void => {
  render(<ThemeProvider theme={theme}><AddAddress /></ThemeProvider>);
};

const save = async (): Promise<void> => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  });
};

describe('AddAddress', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.params = { status: 'add', addressList: [], curr: { id: '', name: 'bob', address: 'g1bob', createdAt: '' } };
  });

  it('stays on the form and says so when adding fails', async () => {
    mocks.add.mockResolvedValue(false);
    show();
    await save();
    expect(mocks.add).toHaveBeenCalledWith('bob', 'g1bob');
    expect(screen.getByText(MESSAGE)).toBeInTheDocument();
    expect(mocks.goBack).not.toHaveBeenCalled();
  });

  it('goes back once the address is stored', async () => {
    mocks.add.mockResolvedValue(true);
    show();
    await save();
    expect(screen.queryByText(MESSAGE)).toBeNull();
    expect(mocks.goBack).toHaveBeenCalledTimes(1);
  });

  it('stays on the form when an edit or a removal fails', async () => {
    mocks.params = { status: 'edit', addressList: [ITEM], curr: ITEM };
    mocks.edit.mockResolvedValue(false);
    mocks.remove.mockResolvedValue(false);
    show();
    await save();
    expect(mocks.edit).toHaveBeenCalledWith('x', 'alice', 'g1alice');
    expect(screen.getByText(MESSAGE)).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByText('Remove Address'));
    });
    expect(mocks.remove).toHaveBeenCalledWith('x');
    expect(mocks.goBack).not.toHaveBeenCalled();
  });

  it('saves once for a double click', async () => {
    let finish: (saved: boolean) => void = () => undefined;
    mocks.add.mockReturnValue(new Promise<boolean>((resolve) => {
      finish = resolve;
    }));
    show();
    const button = screen.getByRole('button', { name: 'Save' });
    await act(async () => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    await act(async () => finish(true));
    expect(mocks.add).toHaveBeenCalledTimes(1);
    expect(mocks.goBack).toHaveBeenCalledTimes(1);
  });

  it('keeps the fields as sent while saving, and editable again after a failure', async () => {
    let finish: (saved: boolean) => void = () => undefined;
    mocks.add.mockReturnValue(new Promise<boolean>((resolve) => {
      finish = resolve;
    }));
    show();
    const fields = [screen.getByPlaceholderText('Label'), screen.getByPlaceholderText('Address')];
    await save();
    fields.forEach(field => expect(field).toHaveAttribute('readonly'));

    await act(async () => finish(false));
    fields.forEach(field => expect(field).not.toHaveAttribute('readonly'));
    expect(screen.getByText(MESSAGE)).toBeInTheDocument();
  });
});

describe('AddAddress left while saving', () => {
  it('does not go back again once the save ends', async () => {
    mocks.params = { status: 'add', addressList: [], curr: { id: '', name: 'bob', address: 'g1bob', createdAt: '' } };
    let finish: (saved: boolean) => void = () => undefined;
    mocks.add.mockReturnValue(new Promise<boolean>((resolve) => {
      finish = resolve;
    }));
    const { unmount } = render(<ThemeProvider theme={theme}><AddAddress /></ThemeProvider>);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });
    unmount();
    await act(async () => finish(true));
    expect(mocks.goBack).not.toHaveBeenCalled();
  });
});
