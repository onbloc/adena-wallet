import { act, fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { Linking } from 'react-native';
import { launchImageLibrary } from 'react-native-image-picker';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useCameraDevice, useCameraPermission, useObjectOutput } from 'react-native-vision-camera';

import { QrScannerScreen } from '../../../../src/containers/main/qr-scanner-screen';
import { AppError, AppErrorCode } from '../../../../src/core/errors';
import { buildDappRequestUrl } from '../../../../src/deeplink/dapp-protocol';
import { DappMethod, DappRequest } from '../../../../src/domain/dapp';
import { HapticKind } from '../../../../src/domain/haptics';
import { HapticsContext } from '../../../../src/hooks/use-haptics';
import NativeAdenaQrImageScanner from '../../../../src/native/NativeAdenaQrImageScanner';
import { MAX_QUEUED_DAPP_REQUESTS, useDappRequestStore } from '../../../../src/stores/dapp-request.store';
import { useToastStore } from '../../../../src/stores/toast.store';
import { normalizeAddress } from '../../../../src/utils/address';
import { anchorPopovers } from '../../../helpers/popover';
import { ACCOUNT, createWrapper, NETWORK } from '../../../helpers/query-wrapper';

jest.mock('@react-navigation/native', () => ({ ...jest.requireActual('@react-navigation/native'), useIsFocused: () => true }));
jest.mock('../../../../src/native/NativeAdenaQrImageScanner', () => ({ __esModule: true, default: { scanQrCodes: jest.fn() } }));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const ADDRESS = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const REQUEST_URL = buildDappRequestUrl({ version: 2, id: 'req-1', method: 'connect', callback: 'https://dapp.example.com/cb', dapp: { name: 'Example' } });

type ScannerOptions = { types: string[]; onObjectsScanned: (objects: { type: string; value?: string }[]) => void };

const permissionMock = useCameraPermission as unknown as jest.Mock;
const deviceMock = useCameraDevice as unknown as jest.Mock;
const outputMock = useObjectOutput as unknown as jest.Mock;
const scanQrCodes = (NativeAdenaQrImageScanner as unknown as { scanQrCodes: jest.Mock }).scanQrCodes;

const permission = (status: string, requestPermission = jest.fn(async () => status === 'authorized')) => ({
  status,
  hasPermission: status === 'authorized',
  canRequestPermission: status === 'not-determined',
  requestPermission,
});

const scan = (...values: string[]): Promise<void> => act(async () => {
  const options = outputMock.mock.calls.at(-1)?.[0] as ScannerOptions;

  options.onObjectsScanned(values.map(value => ({ type: 'qr', value })));
});

const playHaptic = jest.fn();

const WATCH_ACCOUNT = { id: 'watch-1', kind: 'watch', name: 'Watched', address: ADDRESS, createdAt: 0 } as unknown as typeof ACCOUNT;

const setup = async (params: { returnKey?: string } | undefined = { returnKey: 'SendRecipient-1' }, account = ACCOUNT, services: Record<string, unknown> = {}) => {
  const { Wrapper } = createWrapper({
    accountService: { getCurrentAccount: () => account, getAccounts: () => [account], getAddress: () => 'g1self' },
    networkService: { getCurrentNetwork: () => NETWORK, getNetworks: () => [NETWORK] },
    chainRegistry: { forNetwork: () => ({ normalizeAddress: (value: string) => normalizeAddress(value, 'g') }) },
    ...services,
  });
  const navigation = { goBack: jest.fn(), dispatch: jest.fn(), replace: jest.fn() };
  const route = { key: 'QrScanner-1', name: 'QrScanner', params };
  const Screen = QrScannerScreen as unknown as React.ComponentType<{ navigation: unknown; route: unknown }>;

  const { unmount } = await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <HapticsContext value={playHaptic}><Wrapper><Screen navigation={navigation} route={route} /></Wrapper></HapticsContext>
    </SafeAreaProvider>,
  );

  return { navigation, unmount };
};

describe('QrScannerScreen', () => {
  beforeEach(() => {
    permissionMock.mockReturnValue(permission('authorized'));
    deviceMock.mockReturnValue({ id: 'back' });
    outputMock.mockClear();
    playHaptic.mockClear();
    useDappRequestStore.setState({ queue: [], active: null, inFlight: false });
    useToastStore.setState({ toast: null });
  });

  it('returns the first valid address to the opening route once', async () => {
    const { navigation } = await setup();

    expect(screen.getByTestId('camera')).toBeTruthy();
    await scan(`gno:${ADDRESS}?amount=1`);
    await scan(ADDRESS);

    expect(navigation.dispatch).toHaveBeenCalledTimes(1);
    expect(navigation.dispatch).toHaveBeenCalledWith(expect.objectContaining({
      type: 'SET_PARAMS',
      payload: { params: { scannedAddress: ADDRESS } },
      source: 'SendRecipient-1',
    }));
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  it('returns the canonical lowercase address for an uppercase QR and notes ignored parameters', async () => {
    useToastStore.setState({ toast: null });
    const { navigation } = await setup();

    await scan(`GNO:${ADDRESS.toUpperCase()}?AMOUNT=1`);

    expect(navigation.dispatch).toHaveBeenCalledWith(expect.objectContaining({ payload: { params: { scannedAddress: ADDRESS } } }));
    expect(useToastStore.getState().toast).toMatchObject({ message: 'Only the address from this QR code was used.' });
  });

  it('rejects a payment URI for another chain family', async () => {
    const { navigation } = await setup();

    await scan(`cosmos:${ADDRESS}`);

    expect(screen.getByText('Not a valid Gno.land address')).toBeTruthy();
    expect(navigation.dispatch).not.toHaveBeenCalled();
  });

  it('continues to the send flow when opened without a return route', async () => {
    const { navigation } = await setup({});

    await scan(ADDRESS);

    expect(navigation.dispatch).not.toHaveBeenCalled();
    expect(navigation.replace).toHaveBeenCalledWith('SendRecipient', { scannedAddress: ADDRESS });
  });

  it('shows the scanned address instead of starting a send from a view-only wallet', async () => {
    const { navigation } = await setup({}, WATCH_ACCOUNT);

    await scan(ADDRESS);

    expect(navigation.replace).not.toHaveBeenCalled();
    expect(screen.getByText('Scanned address')).toBeTruthy();
    expect(screen.getByText(ADDRESS)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Copy address' }));
    expect(useToastStore.getState().toast).toMatchObject({ message: 'Address copied' });
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('shows the receive sheet and closes from the menu instead of a back arrow', async () => {
    anchorPopovers();
    const { navigation } = await setup();

    expect(screen.getByLabelText('Gno.land wallet address')).toBeTruthy();
    expect(screen.queryByText('Gno.land wallet address')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Show my QR code' }));
    await fireEvent.press(screen.getByTestId('qr-scanner-menu'));
    await fireEvent.press(screen.getByTestId('qr-scanner-close'));

    // Scanning again from there still returns the address to the route that asked.
    expect(navigation.replace).toHaveBeenCalledWith('Receive', { view: 'qr', returnKey: 'SendRecipient-1' });
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  it('hands an Adena request link to the deep link queue and closes', async () => {
    const { navigation } = await setup({});

    await scan(` ${REQUEST_URL} `);
    await scan(ADDRESS);

    expect(useDappRequestStore.getState().queue).toEqual([REQUEST_URL]);
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
    expect(navigation.replace).not.toHaveBeenCalled();
    expect(playHaptic).toHaveBeenCalledWith(HapticKind.SUCCESS);
    expect(useToastStore.getState().toast).toBeNull();
  });

  describe('web app pairing codes', () => {
    const PAIRING_URL = `adena://pair?v=1&key=${'A'.repeat(43)}&expiresAt=1`;
    const CONNECT: DappRequest = {
      requestId: 'p1',
      method: DappMethod.CONNECT,
      callbackUrl: `adena://relay/${'a'.repeat(64)}`,
      callbackOrigin: 'https://gnoswap.io',
      dapp: { name: 'GnoSwap' },
      receivedAt: 0,
    };
    const relay = (pair: () => Promise<DappRequest>, parsePairing = jest.fn()) => ({
      relayService: { isAvailable: () => true, parsePairing, pair: jest.fn(pair), refusePairing: jest.fn(async () => undefined) },
    });

    it('closes, then queues the connect request once the app answers', async () => {
      let answer: (request: DappRequest) => void = () => undefined;
      const services = relay(() => new Promise((resolve) => {
        answer = resolve;
      }));
      const { navigation } = await setup({}, ACCOUNT, services);

      await scan(` ${PAIRING_URL} `, ADDRESS);

      expect(services.relayService.pair).toHaveBeenCalledWith(PAIRING_URL);
      expect(navigation.goBack).toHaveBeenCalledTimes(1);
      expect(navigation.replace).not.toHaveBeenCalled();
      expect(useToastStore.getState().toast).toMatchObject({ message: 'Connecting to the app…' });

      await act(async () => answer(CONNECT));
      expect(useDappRequestStore.getState().queue).toEqual([CONNECT]);
    });

    it('tells the app when too many requests wait', async () => {
      useDappRequestStore.setState({ queue: Array.from({ length: MAX_QUEUED_DAPP_REQUESTS }, (_, index) => `adena://request?payload=${index}`) });
      const services = relay(async () => CONNECT);

      await setup({}, ACCOUNT, services);
      await scan(PAIRING_URL);
      expect(services.relayService.refusePairing).toHaveBeenCalledWith(CONNECT);
    });

    it('shows why pairing failed after closing', async () => {
      const services = relay(async () => {
        throw new AppError(AppErrorCode.REQUEST_EXPIRED, 'The app did not respond. Show a new QR code and try again.');
      });

      await setup({}, ACCOUNT, services);
      await scan(PAIRING_URL);

      expect(useToastStore.getState().toast).toMatchObject({ tone: 'error', message: 'The app did not respond. Show a new QR code and try again.' });
      expect(useDappRequestStore.getState().queue).toEqual([]);
    });

    it('keeps scanning after an expired or invalid code', async () => {
      const services = relay(async () => CONNECT, jest.fn(() => {
        throw new AppError(AppErrorCode.REQUEST_EXPIRED, 'This QR code has expired');
      }));
      const { navigation } = await setup({}, ACCOUNT, services);

      await scan(PAIRING_URL);

      expect(screen.getByText('This QR code has expired')).toBeTruthy();
      expect(services.relayService.pair).not.toHaveBeenCalled();
      expect(navigation.goBack).not.toHaveBeenCalled();
    });

    it('explains that web apps cannot connect without a relay', async () => {
      const { navigation } = await setup({});

      await scan(PAIRING_URL);

      expect(screen.getByText('Connecting to web apps is not available yet.')).toBeTruthy();
      expect(navigation.goBack).not.toHaveBeenCalled();
    });

    it('is ignored when scanning for a recipient', async () => {
      const services = relay(async () => CONNECT);

      await setup(undefined, ACCOUNT, services);
      await scan(PAIRING_URL);

      expect(services.relayService.pair).not.toHaveBeenCalled();
    });
  });

  it('prefers a request link over an address in the same frame', async () => {
    const { navigation } = await setup({});

    await scan(ADDRESS, REQUEST_URL.replace('adena://', 'ADENA://'));

    expect(useDappRequestStore.getState().queue).toEqual([REQUEST_URL.replace('adena://', 'ADENA://')]);
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it('falls back to an address when a request link in the same frame does not parse', async () => {
    const { navigation } = await setup({});

    await scan('adena://request?payload=abc', ADDRESS);

    expect(useDappRequestStore.getState().queue).toEqual([]);
    expect(navigation.replace).toHaveBeenCalledWith('SendRecipient', { scannedAddress: ADDRESS });
  });

  it('keeps scanning after an invalid request link', async () => {
    const { navigation } = await setup({});

    await scan('adena://request?payload=abc');

    expect(screen.getByText('This Adena request is invalid or has expired.')).toBeTruthy();
    expect(navigation.goBack).not.toHaveBeenCalled();
    expect(useDappRequestStore.getState().queue).toEqual([]);
  });

  it('reports a full request queue', async () => {
    useDappRequestStore.setState({ queue: Array.from({ length: MAX_QUEUED_DAPP_REQUESTS }, (_, index) => `adena://request?payload=${index}`) });
    const { navigation } = await setup({});

    await scan(REQUEST_URL);

    expect(useDappRequestStore.getState().queue).not.toContain(REQUEST_URL);
    expect(useToastStore.getState().toast).toMatchObject({ tone: 'error', message: 'Too many pending requests. Try again later.' });
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  it('only accepts addresses when scanning for a recipient', async () => {
    const { navigation } = await setup();

    await scan(REQUEST_URL);

    expect(screen.getByText('Not a valid Gno.land address')).toBeTruthy();
    expect(useDappRequestStore.getState().queue).toEqual([]);
    expect(navigation.goBack).not.toHaveBeenCalled();
  });

  it('shows an error for an invalid code and keeps scanning', async () => {
    const { navigation } = await setup();

    await scan('https://example.com');
    expect(screen.getByText('Not a valid Gno.land address')).toBeTruthy();
    expect(navigation.dispatch).not.toHaveBeenCalled();
    expect(playHaptic).not.toHaveBeenCalled();

    await scan(ADDRESS);
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
    expect(playHaptic).toHaveBeenCalledWith(HapticKind.SUCCESS);
  });

  it('requests permission on open', async () => {
    const requestPermission = jest.fn(async () => false);

    permissionMock.mockReturnValue(permission('not-determined', requestPermission));
    await setup();

    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Camera access needed')).toBeTruthy();
  });

  it('offers the settings when the permission is denied', async () => {
    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);

    permissionMock.mockReturnValue(permission('denied'));
    await setup();

    expect(screen.queryByTestId('camera')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Open settings' }));
    expect(openSettings).toHaveBeenCalledTimes(1);
  });

  it('scans QR codes with the system object output, not MLKit', async () => {
    await setup();

    expect(outputMock.mock.calls.at(-1)?.[0]).toMatchObject({ types: ['qr'] });
  });

  it('reads an address from a picked photo', async () => {
    (launchImageLibrary as jest.Mock).mockResolvedValue({ assets: [{ uri: 'file:///tmp/qr.png' }] });
    scanQrCodes.mockResolvedValue([ADDRESS]);
    const { navigation } = await setup();

    await fireEvent.press(screen.getByRole('button', { name: 'From photos' }));

    expect(scanQrCodes).toHaveBeenCalledWith('file:///tmp/qr.png');
    expect(navigation.dispatch).toHaveBeenCalledWith(expect.objectContaining({ payload: { params: { scannedAddress: ADDRESS } } }));
  });

  const deferPhotoScan = (): ((payload: string) => Promise<void>) => {
    let finish: (payloads: string[]) => void = () => undefined;

    (launchImageLibrary as jest.Mock).mockResolvedValue({ assets: [{ uri: 'file:///tmp/qr.png' }] });
    scanQrCodes.mockImplementation(() => new Promise((resolve) => {
      finish = resolve;
    }));

    return payload => act(async () => finish([payload]));
  };

  it('pauses live scans while a photo is decoded, so the photo result is used', async () => {
    const finishPhoto = deferPhotoScan();
    const other = 'g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj';
    const { navigation } = await setup();

    await fireEvent.press(screen.getByRole('button', { name: 'From photos' }));
    await scan(other);
    expect(navigation.dispatch).not.toHaveBeenCalled();

    await finishPhoto(ADDRESS);
    expect(navigation.dispatch).toHaveBeenCalledTimes(1);
    expect(navigation.dispatch).toHaveBeenCalledWith(expect.objectContaining({ payload: { params: { scannedAddress: ADDRESS } } }));
  });

  it('drops a photo result that arrives after the scanner was dismissed', async () => {
    const finishPhoto = deferPhotoScan();
    const { navigation, unmount } = await setup();

    await fireEvent.press(screen.getByRole('button', { name: 'From photos' }));
    await unmount();
    await finishPhoto(ADDRESS);

    expect(navigation.dispatch).not.toHaveBeenCalled();
    expect(navigation.goBack).not.toHaveBeenCalled();
  });

  it('explains a photo without a QR code', async () => {
    (launchImageLibrary as jest.Mock).mockResolvedValue({ assets: [{ uri: 'file:///tmp/none.png' }] });
    scanQrCodes.mockResolvedValue([]);
    const { navigation } = await setup();

    await fireEvent.press(screen.getByRole('button', { name: 'From photos' }));

    expect(screen.getByText('No QR code found in this photo')).toBeTruthy();
    expect(navigation.dispatch).not.toHaveBeenCalled();
  });

  it('explains a missing camera', async () => {
    deviceMock.mockReturnValue(undefined);
    await setup();

    expect(screen.getByText('No camera available')).toBeTruthy();
  });
});
