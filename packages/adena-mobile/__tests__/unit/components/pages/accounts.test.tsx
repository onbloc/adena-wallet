import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { AccountsPage, AccountsPageProps } from '../../../../src/components/pages';
import { lightColors } from '../../../../src/theme';
import { renderPage } from './render-page';

const props = (overrides: Partial<AccountsPageProps> = {}): AccountsPageProps => ({
  current: { id: 'a1', name: 'Account 1', address: 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5' },
  accounts: [
    { id: 'a2', name: 'A very long account name that should still render fine', address: 'g1abcdefghij0123456789xyzw', balance: '58.82 GNOT' },
    { id: 'w1', name: 'moul', address: 'g1manfred47kzduec920z88wfr64ylksmdcedlf5', viewOnly: true },
  ],
  onSelect: jest.fn(),
  onAddWallet: jest.fn(),
  onOpenWalletSettings: jest.fn(),
  ...overrides,
});

describe('AccountsPage', () => {
  it('shows the current wallet and switches to the others', async () => {
    const page = props();

    await renderPage(<AccountsPage {...page} />);

    expect(screen.getByText('Switch wallet')).toBeTruthy();
    expect(screen.getByText('Account 1')).toBeTruthy();
    expect(screen.getByText('g1jg8m...fvsqf5')).toBeTruthy();
    expect(screen.getByText('58.82 GNOT')).toBeTruthy();
    // The view-only row shows the eye instead of the avatar.
    expect(screen.getAllByTestId('wallet-avatar-view-only')).toHaveLength(1);

    await fireEvent.press(screen.getByTestId('account-a2'));
    await fireEvent.press(screen.getByTestId('account-w1'));
    await fireEvent.press(screen.getByRole('button', { name: 'Add wallet' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Wallet settings' }));

    expect(page.onSelect).toHaveBeenNthCalledWith(1, 'a2');
    expect(page.onSelect).toHaveBeenNthCalledWith(2, 'w1');
    expect(page.onAddWallet).toHaveBeenCalledTimes(1);
    expect(page.onOpenWalletSettings).toHaveBeenCalledTimes(1);
  });

  it('draws 76pt rows and a secondary Wallet settings button', async () => {
    await renderPage(<AccountsPage {...props()} />);

    expect(screen.getByTestId('account-a2')).toHaveStyle({ minHeight: 76 });
    expect(screen.getByTestId('accounts-add')).toHaveStyle({ minHeight: 76 });
    expect(screen.getByTestId('accounts-settings')).toHaveStyle({ backgroundColor: lightColors.action.secondary });
  });

  it('shows an eye for a view-only current wallet and handles a single wallet', async () => {
    await renderPage(<AccountsPage {...props({ current: { id: 'w1', name: 'moul', address: 'g1manfred47kzduec920z88wfr64ylksmdcedlf5', viewOnly: true }, accounts: [] })} />);

    expect(screen.getByTestId('wallet-avatar-view-only')).toBeTruthy();
    expect(screen.queryByTestId('account-a2')).toBeNull();
    expect(screen.getByTestId('accounts-add')).toBeTruthy();
  });
});
