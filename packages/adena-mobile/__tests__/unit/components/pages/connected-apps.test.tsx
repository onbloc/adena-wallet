import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { ConnectedAppsPage } from '../../../../src/components/pages';
import { renderPage } from './render-page';

jest.mock('../../../../src/components/molecules/popover-menu', () => ({ PopoverMenu: jest.requireActual('../../../helpers/popover-menu-mock').MockPopoverMenu }));

describe('ConnectedAppsPage', () => {
  it('lists apps and disconnects the pressed one', async () => {
    const onDisconnect = jest.fn();
    const onBack = jest.fn();
    const apps = [
      { origin: 'https://gnoswap.io', name: 'Gnoswap', detail: 'Connected 2 days ago' },
      { origin: 'https://gnoscan.io', name: 'Gnoscan', detail: 'Connected today' },
    ];

    await renderPage(<ConnectedAppsPage apps={apps} onDisconnect={onDisconnect} onBack={onBack} />);

    expect(screen.getByText('Manage connections')).toBeTruthy();
    expect(screen.getByText('https://gnoscan.io')).toBeTruthy();
    expect(screen.getByText('Connected today')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Disconnect Gnoscan' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'More options' }));
    await fireEvent.press(screen.getByTestId('connected-apps-edit'));
    await fireEvent.press(screen.getByRole('button', { name: 'Disconnect Gnoscan' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(onDisconnect).toHaveBeenCalledWith('https://gnoscan.io');
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('renders an empty list', async () => {
    await renderPage(<ConnectedAppsPage apps={[]} onDisconnect={jest.fn()} onBack={jest.fn()} />);

    expect(screen.getByText('No connected apps')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'More options' })).toBeNull();
  });
});
