import { Linking, Platform } from 'react-native';

import { openDappCallback, setRelayCallbackHandler } from '../../../src/deeplink/open-dapp-callback';
import NativeAdenaInjectSheet from '../../../src/native/NativeAdenaInjectSheet';

jest.mock('../../../src/native/NativeAdenaInjectSheet', () => ({ __esModule: true, default: { openBrowsable: jest.fn() } }));

const native = NativeAdenaInjectSheet as unknown as { openBrowsable: jest.Mock };
const CALLBACK = 'https://dapp.example.com/cb?response=x';

describe('openDappCallback', () => {
  const os = Platform.OS;

  afterEach(() => {
    Platform.OS = os;
    jest.restoreAllMocks();
  });

  it('sends relay answers through the relay handler instead of opening them', async () => {
    const openURL = jest.spyOn(Linking, 'openURL');
    const handler = jest.fn(async () => undefined);
    const relayUrl = `adena://relay/${'a'.repeat(64)}?response=x`;

    Platform.OS = 'android';
    setRelayCallbackHandler(handler);
    await openDappCallback(relayUrl);
    setRelayCallbackHandler(null);
    await openDappCallback(relayUrl);

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith(relayUrl);
    expect(native.openBrowsable).not.toHaveBeenCalledWith(relayUrl);
    expect(openURL).not.toHaveBeenCalled();
  });

  it('opens only a BROWSABLE target on Android', async () => {
    const openURL = jest.spyOn(Linking, 'openURL');

    Platform.OS = 'android';
    await openDappCallback(CALLBACK);

    expect(native.openBrowsable).toHaveBeenCalledWith(CALLBACK);
    expect(openURL).not.toHaveBeenCalled();
  });

  it('opens the URL directly on iOS', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);

    Platform.OS = 'ios';
    await openDappCallback(CALLBACK);

    expect(openURL).toHaveBeenCalledWith(CALLBACK);
  });
});
