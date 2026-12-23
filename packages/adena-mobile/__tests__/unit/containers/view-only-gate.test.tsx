import { fireEvent, screen } from '@testing-library/react-native';
import React, { ReactElement } from 'react';
import { Text } from 'react-native';

import { requireSigningAccount } from '../../../src/containers/main/view-only-gate';
import { renderScreen, resetStores, setupWallet } from '../../helpers/render-screen';

const Signing = (): ReactElement => <Text>signing screen</Text>;
const Gated = requireSigningAccount(Signing);

describe('requireSigningAccount', () => {
  beforeEach(resetStores);

  it('renders the screen for a signing account', async () => {
    const { env } = await setupWallet();

    await renderScreen(Gated, { env });
    expect(screen.getByText('signing screen')).toBeTruthy();
  });

  it('shows the view-only notice and offers to switch wallets', async () => {
    const { env, network } = await setupWallet();

    await env.container.accountService.addWatchAccount('g1manfred47kzduec920z88wfr64ylksmdcedlf5', network);
    const { navigation } = await renderScreen(Gated, { env });

    expect(screen.queryByText('signing screen')).toBeNull();
    expect(screen.getByText('This is a view-only wallet')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Switch wallet' }));
    expect(navigation.replace).toHaveBeenCalledWith('Accounts');
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.goBack).toHaveBeenCalled();
  });
});
