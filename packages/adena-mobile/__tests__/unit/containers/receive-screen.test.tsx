import Clipboard from '@react-native-clipboard/clipboard';
import { fireEvent, screen } from '@testing-library/react-native';

import { ReceiveScreen } from '../../../src/containers/main/receive-screen';
import { formatAddress } from '../../../src/utils/address';
import { renderScreen, resetStores, setupWallet, toastMessage } from '../../helpers/render-screen';

describe('ReceiveScreen', () => {
  beforeEach(resetStores);

  it('copies the current address and closes, or shows it as a QR code', async () => {
    const { env, account, address } = await setupWallet();
    const { navigation } = await renderScreen(ReceiveScreen, { env });

    expect(screen.getByText(account.name)).toBeTruthy();
    expect(screen.getByText(formatAddress(address))).toBeTruthy();
    // The sheet closes by drag or back; it has no X.
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Show QR' }));
    expect(screen.getByLabelText(`QR code of ${address}`)).toBeTruthy();
    expect(navigation.goBack).not.toHaveBeenCalled();
  });

  it('copies the address with a confirmation and closes the sheet', async () => {
    const { env, address } = await setupWallet();
    const { navigation } = await renderScreen(ReceiveScreen, { env });

    await fireEvent.press(screen.getByRole('button', { name: 'Copy address' }));
    expect(Clipboard.setString).toHaveBeenCalledWith(address);
    expect(toastMessage()).toBe('Address copied');
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });
});
