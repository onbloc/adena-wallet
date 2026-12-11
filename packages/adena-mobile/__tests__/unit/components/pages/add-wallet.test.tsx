import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { AddWalletPage, AddWalletPageProps } from '../../../../src/components/pages';
import { renderPage } from './render-page';

const props = (overrides: Partial<AddWalletPageProps> = {}): AddWalletPageProps => ({
  onCreate: jest.fn(),
  onAddViewOnly: jest.fn(),
  onImport: jest.fn(),
  onClose: jest.fn(),
  ...overrides,
});

describe('AddWalletPage', () => {
  it('offers create, view-only and import as three 72pt rows without descriptions', async () => {
    const page = props();

    await renderPage(<AddWalletPage {...page} />);

    await fireEvent.press(screen.getByTestId('add-wallet-create'));
    await fireEvent.press(screen.getByTestId('add-wallet-view-only'));
    await fireEvent.press(screen.getByTestId('add-wallet-import'));
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));

    for (const label of ['Create a new wallet', 'Add a view-only wallet', 'Import a new wallet']) {
      expect(screen.getByRole('button', { name: label })).toHaveStyle({ minHeight: 72 });
    }

    expect(screen.queryByText('Recovery phrase')).toBeNull();
    expect(screen.queryByTestId('add-wallet-import-key')).toBeNull();
    expect(page.onCreate).toHaveBeenCalledTimes(1);
    expect(page.onAddViewOnly).toHaveBeenCalledTimes(1);
    expect(page.onImport).toHaveBeenCalledTimes(1);
    expect(page.onClose).toHaveBeenCalledTimes(1);
  });

  it('blocks the menu while an account is being created', async () => {
    const page = props({ creating: true });

    await renderPage(<AddWalletPage {...page} />);

    await fireEvent.press(screen.getByTestId('add-wallet-create'));
    await fireEvent.press(screen.getByTestId('add-wallet-view-only'));
    expect(page.onCreate).not.toHaveBeenCalled();
    expect(page.onAddViewOnly).not.toHaveBeenCalled();
  });
});
