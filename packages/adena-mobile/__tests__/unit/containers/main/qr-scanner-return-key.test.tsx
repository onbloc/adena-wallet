import { createNavigationContainerRef, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator, NativeStackScreenProps } from '@react-navigation/native-stack';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React, { ReactElement } from 'react';
import { Pressable, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useObjectOutput } from 'react-native-vision-camera';

import { QrScannerScreen } from '../../../../src/containers/main/qr-scanner-screen';
import { ReceiveScreen } from '../../../../src/containers/main/receive-screen';
import { buildDappRequestUrl } from '../../../../src/deeplink/dapp-protocol';
import { MainStackParamList } from '../../../../src/navigation/types';
import { useDappRequestStore } from '../../../../src/stores/dapp-request.store';
import { useToastStore } from '../../../../src/stores/toast.store';
import { normalizeAddress } from '../../../../src/utils/address';
import { ACCOUNT, createWrapper, NETWORK } from '../../../helpers/query-wrapper';

jest.mock('../../../../src/native/NativeAdenaQrImageScanner', () => ({ __esModule: true, default: { scanQrCodes: jest.fn() } }));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const ADDRESS = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const REQUEST_URL = buildDappRequestUrl({ version: 1, id: 'req-1', method: 'connect', callback: 'https://dapp.example.com/cb', dapp: { name: 'Example' } });

type ScannerOptions = { onObjectsScanned: (objects: { type: string; value?: string }[]) => void };

const outputMock = useObjectOutput as unknown as jest.Mock;

const scan = (value: string): Promise<void> => act(async () => {
  const options = outputMock.mock.calls.at(-1)?.[0] as ScannerOptions;

  options.onObjectsScanned([{ type: 'qr', value }]);
});

type TestParamList = Pick<MainStackParamList, 'QrScanner' | 'Receive'> & {
  Home: undefined;
  SendNft: { scannedAddress?: string } | undefined;
  SendRecipient: { scannedAddress?: string } | undefined;
};

// Stand-ins for the send screens: they open the scanner with their own key, as the real ones do.
const SendStub = ({ navigation, route }: NativeStackScreenProps<TestParamList, 'SendNft' | 'SendRecipient'>): ReactElement => (
  <>
    <Text testID={`${route.name}-recipient`}>{route.params?.scannedAddress ?? ''}</Text>
    <Pressable accessibilityRole='button' accessibilityLabel={`${route.name} scan`} onPress={() => navigation.navigate('QrScanner', { returnKey: route.key })} />
  </>
);

const HomeStub = ({ navigation }: NativeStackScreenProps<TestParamList, 'Home'>): ReactElement => (
  <>
    <Pressable accessibilityRole='button' accessibilityLabel='Home scan' onPress={() => navigation.navigate('QrScanner')} />
    <Pressable accessibilityRole='button' accessibilityLabel='Home receive' onPress={() => navigation.navigate('Receive')} />
    <Pressable accessibilityRole='button' accessibilityLabel='Home send NFT' onPress={() => navigation.navigate('SendNft')} />
    <Pressable accessibilityRole='button' accessibilityLabel='Home send token' onPress={() => navigation.navigate('SendRecipient')} />
  </>
);

const Stack = createNativeStackNavigator<TestParamList>();

const setup = async () => {
  const { Wrapper } = createWrapper({
    accountService: { getCurrentAccount: () => ACCOUNT, getAccounts: () => [ACCOUNT], getAddress: () => 'g1self' },
    networkService: { getCurrentNetwork: () => NETWORK, getNetworks: () => [NETWORK] },
    chainRegistry: { forNetwork: () => ({ normalizeAddress: (value: string) => normalizeAddress(value, 'g') }) },
  });
  const ref = createNavigationContainerRef<TestParamList>();

  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <Wrapper>
        <NavigationContainer ref={ref}>
          <Stack.Navigator screenOptions={{ headerShown: false }}>
            <Stack.Screen name='Home' component={HomeStub} />
            <Stack.Screen name='SendNft' component={SendStub} />
            <Stack.Screen name='SendRecipient' component={SendStub} />
            <Stack.Screen name='QrScanner' component={QrScannerScreen as unknown as React.ComponentType} />
            <Stack.Screen name='Receive' component={ReceiveScreen as unknown as React.ComponentType} />
          </Stack.Navigator>
        </NavigationContainer>
      </Wrapper>
    </SafeAreaProvider>,
  );

  const routeNames = (): string[] => ref.getRootState()!.routes.map(route => route.name);
  const press = (name: string): Promise<void> => fireEvent.press(screen.getByRole('button', { name }));
  // Scanner -> "Show my QR code" (receive sheet) -> "Scan a QR code" (scanner again).
  const roundTripThroughMyQr = async (): Promise<void> => {
    await press('Show my QR code');
    await waitFor(() => expect(routeNames().at(-1)).toBe('Receive'));
    await press('Scan a QR code');
    await waitFor(() => expect(routeNames().at(-1)).toBe('QrScanner'));
  };

  return { ref, routeNames, press, roundTripThroughMyQr };
};

describe('QrScanner return target across in-scanner navigation', () => {
  beforeEach(() => {
    outputMock.mockClear();
    useDappRequestStore.setState({ queue: [], active: null, inFlight: false });
    useToastStore.setState({ toast: null });
  });

  it.each(['SendNft', 'SendRecipient'])('returns the address to %s after a round trip through my QR code', async (origin) => {
    const { routeNames, press, roundTripThroughMyQr } = await setup();

    await press(`Home send ${origin === 'SendNft' ? 'NFT' : 'token'}`);
    await press(`${origin} scan`);
    await roundTripThroughMyQr();
    await scan(ADDRESS);

    await waitFor(() => expect(routeNames()).toEqual(['Home', origin]));
    expect(screen.getByTestId(`${origin}-recipient`)).toHaveTextContent(ADDRESS);
  });

  it('keeps the return target across repeated round trips', async () => {
    const { routeNames, press, roundTripThroughMyQr } = await setup();

    await press('Home send NFT');
    await press('SendNft scan');
    await roundTripThroughMyQr();
    await roundTripThroughMyQr();
    await scan(ADDRESS);

    await waitFor(() => expect(routeNames()).toEqual(['Home', 'SendNft']));
    expect(screen.getByTestId('SendNft-recipient')).toHaveTextContent(ADDRESS);
  });

  it('still only accepts addresses after the round trip when scanning for a recipient', async () => {
    const { routeNames, press, roundTripThroughMyQr } = await setup();

    await press('Home send NFT');
    await press('SendNft scan');
    await roundTripThroughMyQr();
    await scan(REQUEST_URL);

    expect(screen.getByText('Not a valid Gno.land address')).toBeTruthy();
    expect(useDappRequestStore.getState().queue).toEqual([]);
    expect(routeNames()).toEqual(['Home', 'SendNft', 'QrScanner']);
  });

  it('leaves the send screen untouched when the receive sheet is closed instead', async () => {
    const { ref, routeNames, press } = await setup();

    await press('Home send NFT');
    await press('SendNft scan');
    await press('Show my QR code');
    await waitFor(() => expect(routeNames().at(-1)).toBe('Receive'));
    await act(async () => ref.goBack());

    await waitFor(() => expect(routeNames()).toEqual(['Home', 'SendNft']));
    expect(screen.getByTestId('SendNft-recipient')).toHaveTextContent('');
  });

  it('still starts a token send from a standalone scan after a round trip', async () => {
    const { routeNames, press, roundTripThroughMyQr } = await setup();

    await press('Home scan');
    await roundTripThroughMyQr();
    await scan(ADDRESS);

    await waitFor(() => expect(routeNames()).toEqual(['Home', 'SendRecipient']));
    expect(screen.getByTestId('SendRecipient-recipient')).toHaveTextContent(ADDRESS);
  });

  it('still starts a token send when scanning from a receive sheet opened on Home', async () => {
    const { routeNames, press } = await setup();

    await press('Home receive');
    await press('Show QR');
    await press('Scan a QR code');
    await waitFor(() => expect(routeNames().at(-1)).toBe('QrScanner'));
    await scan(ADDRESS);

    await waitFor(() => expect(routeNames()).toEqual(['Home', 'SendRecipient']));
    expect(screen.getByTestId('SendRecipient-recipient')).toHaveTextContent(ADDRESS);
  });
});
