import { toBase64 } from '@cosmjs/encoding';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { LedgerConnectFlow } from '../../../../src/containers/ledger/ledger-connect-flow';
import { ContainerProvider } from '../../../../src/di/container-provider';
import { BluetoothState } from '../../../../src/infrastructure/ledger/ledger-transport';
import { createFakeLedger, createFakeLedgerTransport, FAKE_DEVICE } from '../../../helpers/fake-ledger';
import { createTestContainer } from '../../../helpers/test-container';
import { wrapPage } from '../../components/pages/render-page';

const setup = async ({ existing = [] as number[], configure = (_bluetooth: ReturnType<typeof createFakeLedgerTransport>) => undefined } = {}) => {
  const ledger = createFakeLedger();
  const bluetooth = createFakeLedgerTransport(ledger);
  const { container } = createTestContainer({ ledgerTransport: bluetooth.factory });
  const existingKeys = new Set(await Promise.all(existing.map(async hdIndex => toBase64((await ledger.keyPairAt(hdIndex)).publicKey))));
  const onSubmit = jest.fn();
  const onBack = jest.fn();

  configure(bluetooth);
  const view = await render(wrapPage(
    <ContainerProvider container={container}>
      <LedgerConnectFlow isExisting={publicKey => existingKeys.has(publicKey)} onSubmit={onSubmit} onBack={onBack} />
    </ContainerProvider>,
  ));

  return { ledger, bluetooth, container, onSubmit, onBack, view };
};

describe('LedgerConnectFlow', () => {
  it('finds the device, waits for the app and lists accounts not in the wallet', async () => {
    const { ledger, onSubmit } = await setup({ existing: [0] });

    await fireEvent.press(await screen.findByTestId(`connect-ledger-device-${FAKE_DEVICE.id}`));
    expect(await screen.findByTestId('select-account-1')).toBeTruthy();
    expect(screen.queryByTestId('select-account-0')).toBeNull();
    expect(screen.getByText('Ledger 2')).toBeTruthy();

    await waitFor(() => expect(screen.getByTestId('select-accounts-submit')).toBeEnabled());
    await fireEvent.press(screen.getByTestId('select-accounts-submit'));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith({
      accounts: [{ hdIndex: 1, publicKey: toBase64((await ledger.keyPairAt(1)).publicKey) }],
      deviceName: FAKE_DEVICE.name,
      deviceId: FAKE_DEVICE.id,
    });
  });

  it('asks to turn on Bluetooth and starts over once it is on', async () => {
    const { bluetooth } = await setup({
      configure: (fake) => {
        fake.control.state = BluetoothState.POWERED_OFF;
      },
    });

    expect(await screen.findByText('Turn on Bluetooth')).toBeTruthy();
    bluetooth.control.state = BluetoothState.POWERED_ON;
    await fireEvent.press(screen.getByTestId('connect-ledger-action'));
    expect(await screen.findByTestId(`connect-ledger-device-${FAKE_DEVICE.id}`)).toBeTruthy();
  });

  it('shows the pairing failure with a retry', async () => {
    await setup({
      configure: (fake) => {
        fake.control.connectError = Object.assign(new Error('pairing failed'), { name: 'PairingFailed' });
      },
    });

    await fireEvent.press(await screen.findByTestId(`connect-ledger-device-${FAKE_DEVICE.id}`));
    expect(await screen.findByText('Pairing failed')).toBeTruthy();
    expect(screen.getByTestId('connect-ledger-action')).toBeTruthy();
  });

  it('reconnects to the same device for the next page after the link dropped, keeping the list', async () => {
    const { bluetooth, container } = await setup();

    await fireEvent.press(await screen.findByTestId(`connect-ledger-device-${FAKE_DEVICE.id}`));
    await fireEvent.press(await screen.findByTestId('select-account-1'));
    bluetooth.dropLink();
    expect(container.ledgerService.connectedDevice).toBeNull();

    await fireEvent.press(screen.getByTestId('select-accounts-more'));
    expect(await screen.findByTestId('select-account-5')).toBeTruthy();
    expect(screen.getByTestId('select-account-0')).toBeTruthy();
    expect(bluetooth.control.connects).toBe(2);
    expect(container.ledgerService.connectedDevice?.id).toBe(FAKE_DEVICE.id);
  });

  it('reads the next page from the picked Ledger after another request linked a different one', async () => {
    const OTHER_DEVICE = { id: 'nano-x-9f8e', name: 'Nano X 9F8E' };
    const { bluetooth, container } = await setup();

    bluetooth.control.devices = [FAKE_DEVICE, OTHER_DEVICE];
    await fireEvent.press(await screen.findByTestId(`connect-ledger-device-${FAKE_DEVICE.id}`));
    expect(await screen.findByTestId('select-account-0')).toBeTruthy();
    await container.ledgerService.connect(OTHER_DEVICE);

    await fireEvent.press(screen.getByTestId('select-accounts-more'));
    expect(await screen.findByTestId('select-account-5')).toBeTruthy();
    expect(container.ledgerService.connectedDevice?.id).toBe(FAKE_DEVICE.id);
  });

  it('cancels the device request when the screen goes away', async () => {
    const { ledger, view, container } = await setup();

    ledger.state.appName = 'BOLOS';
    await fireEvent.press(await screen.findByTestId(`connect-ledger-device-${FAKE_DEVICE.id}`));
    expect(await screen.findByText('Open the Cosmos app on your Ledger')).toBeTruthy();
    await view.unmount();
    // The link was closed with the cancelled wait.
    await waitFor(() => expect(container.ledgerService.connectedDevice).toBeNull());
  });
});
