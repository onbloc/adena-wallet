import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import { AddNetworkScreen } from '../../../src/containers/main/add-network-screen';
import { renderScreen, resetStores, setupWallet } from '../../helpers/render-screen';

const fill = async (name: string, url: string, chainId = 'gnoland-1'): Promise<void> => {
  await fireEvent.changeText(screen.getByLabelText('Network name'), name);
  await fireEvent.changeText(screen.getByLabelText('RPC URL'), url);
  await fireEvent.changeText(screen.getByLabelText('Chain ID'), chainId);
};

describe('AddNetworkScreen', () => {
  beforeEach(resetStores);

  it('rejects URLs without a scheme and clears the error on edit', async () => {
    const { env } = await setupWallet();

    await renderScreen(AddNetworkScreen, { env });
    await fill('My node', 'my.node');
    await fireEvent.press(screen.getByRole('button', { name: 'Add network' }));

    expect(await screen.findByText('URL must start with http:// or https://')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('RPC URL'), 'https://my.node');
    expect(screen.queryByText('URL must start with http:// or https://')).toBeNull();
  });

  it('adds and selects the network, then refuses a duplicate', async () => {
    const { env } = await setupWallet();
    const { navigation } = await renderScreen(AddNetworkScreen, { env });

    await fill('My node', 'https://my.node/');
    await fireEvent.press(screen.getByRole('button', { name: 'Add network' }));

    await waitFor(() => expect(navigation.pop).toHaveBeenCalledWith(2));
    expect(env.container.networkService.getCurrentNetwork()).toMatchObject({ networkName: 'My node', chainId: 'gnoland-1', isCustom: true });

    // The submit guard stays set once the screen is leaving, so the duplicate goes through a fresh screen.
    const again = await renderScreen(AddNetworkScreen, { env });

    await fill('My node', 'https://my.node/');
    await fireEvent.press(screen.getByRole('button', { name: 'Add network' }));
    expect(await screen.findByText('This network is already added')).toBeTruthy();
    expect(again.navigation.pop).not.toHaveBeenCalled();
  });

  it('refuses a chain id the node does not report', async () => {
    const { env } = await setupWallet();
    const { navigation } = await renderScreen(AddNetworkScreen, { env });

    await fill('My node', 'https://my.node', 'gnoland-2');
    await fireEvent.press(screen.getByRole('button', { name: 'Add network' }));

    expect(await screen.findByText(/This node reports chain ID "gnoland-1", not "gnoland-2"/)).toBeTruthy();
    expect(navigation.pop).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.goBack).toHaveBeenCalled();
  });
});
