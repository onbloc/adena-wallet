import { fireEvent, screen } from '@testing-library/react-native';

import { ConnectedAppsScreen } from '../../../src/containers/main/connected-apps-screen';
import { anchorPopovers } from '../../helpers/popover';
import { renderScreen, resetStores, setupWallet } from '../../helpers/render-screen';

beforeEach(anchorPopovers);

describe('ConnectedAppsScreen', () => {
  beforeEach(resetStores);

  it('lists apps by name and origin and disconnects them', async () => {
    const { env, account, network } = await setupWallet();

    env.container.connectedAppService.touch('https://swap.example', { name: 'Swap' }, account.id, network.id);
    env.container.connectedAppService.touch('https://old.example', { name: 'Old' }, 'gone-account', 'gone-network');
    const { navigation } = await renderScreen(ConnectedAppsScreen, { env });

    expect(screen.getByText('Manage connections')).toBeTruthy();
    expect(screen.getByText('Swap')).toBeTruthy();
    expect(screen.getByText('https://old.example')).toBeTruthy();
    // The network and account line is gone.
    expect(screen.queryByText(`${network.networkName} · ${account.name}`)).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'More options' }));
    await fireEvent.press(screen.getByTestId('connected-apps-edit'));
    await fireEvent.press(screen.getByRole('button', { name: 'Disconnect Swap' }));

    expect(screen.queryByText('https://swap.example')).toBeNull();
    expect(env.container.connectedAppService.getConnectedApps()).toHaveLength(1);

    await fireEvent.press(screen.getByRole('button', { name: 'More options' }));
    await fireEvent.press(screen.getByTestId('connected-apps-disconnect-all'));
    await fireEvent.press(screen.getByRole('button', { name: 'Disconnect all' }));

    expect(env.container.connectedAppService.getConnectedApps()).toHaveLength(0);
    expect(screen.getByText('No connected apps')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('lists Edit before Disconnect all', async () => {
    const { env, account, network } = await setupWallet();

    env.container.connectedAppService.touch('https://swap.example', { name: 'Swap' }, account.id, network.id);
    await renderScreen(ConnectedAppsScreen, { env });
    await fireEvent.press(screen.getByRole('button', { name: 'More options' }));

    expect(screen.getAllByRole('menuitem').map(item => item.props.testID)).toEqual(['connected-apps-edit', 'connected-apps-disconnect-all']);
  });

  it('shows and disconnects only one account\'s connections when scoped to it', async () => {
    const { env, account, network } = await setupWallet();

    env.container.connectedAppService.touch('https://swap.example', { name: 'Swap' }, account.id, network.id);
    env.container.connectedAppService.touch('https://swap.example', { name: 'Swap' }, 'other-account', network.id);
    env.container.connectedAppService.touch('https://other.example', { name: 'Other' }, 'other-account', network.id);
    await renderScreen(ConnectedAppsScreen, { env, params: { accountId: account.id } });

    expect(screen.getByText('Swap')).toBeTruthy();
    expect(screen.queryByText('Other')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'More options' }));
    await fireEvent.press(screen.getByTestId('connected-apps-disconnect-all'));
    await fireEvent.press(screen.getByRole('button', { name: 'Disconnect all' }));

    expect(env.container.connectedAppService.getConnectedApps().map(app => [app.origin, app.accountId]).sort())
      .toEqual([['https://other.example', 'other-account'], ['https://swap.example', 'other-account']]);
  });
});
