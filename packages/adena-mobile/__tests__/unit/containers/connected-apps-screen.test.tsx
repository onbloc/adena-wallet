import { fireEvent, screen } from '@testing-library/react-native';

import { ConnectedAppsScreen } from '../../../src/containers/main/connected-apps-screen';
import { renderScreen, resetStores, setupWallet } from '../../helpers/render-screen';

jest.mock('../../../src/components/molecules/popover-menu', () => ({ PopoverMenu: jest.requireActual('../../helpers/popover-menu-mock').MockPopoverMenu }));

describe('ConnectedAppsScreen', () => {
  beforeEach(resetStores);

  it('lists apps with their network and account and disconnects them', async () => {
    const { env, account, network } = await setupWallet();

    env.container.connectedAppService.touch('https://swap.example', { name: 'Swap' }, account.id, network.id);
    env.container.connectedAppService.touch('https://old.example', { name: 'Old' }, 'gone-account', 'gone-network');
    const { navigation } = await renderScreen(ConnectedAppsScreen, { env });

    expect(screen.getByText('Manage connections')).toBeTruthy();
    expect(screen.getByText(`${network.networkName} · ${account.name}`)).toBeTruthy();
    expect(screen.getByText('gone-network · Removed account')).toBeTruthy();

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
});
