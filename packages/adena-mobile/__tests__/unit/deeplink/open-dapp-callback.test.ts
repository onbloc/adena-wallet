import { Linking, Platform } from 'react-native';

import { openDappCallback, setRelayCallbackHandler } from '../../../src/deeplink/open-dapp-callback';
import NativeAdenaInjectSheet from '../../../src/native/NativeAdenaInjectSheet';

jest.mock('../../../src/native/NativeAdenaInjectSheet', () => ({ __esModule: true, default: { openBrowsable: jest.fn(async () => true) } }));

const native = NativeAdenaInjectSheet as unknown as { openBrowsable: jest.Mock };
const CALLBACK = 'https://dapp.example.com/cb#response=x';

describe('openDappCallback', () => {
  const os = Platform.OS;

  afterEach(() => {
    Platform.OS = os;
    jest.restoreAllMocks();
  });

  it('sends relay answers through the relay handler instead of opening them', async () => {
    const openURL = jest.spyOn(Linking, 'openURL');
    const handler = jest.fn(async () => undefined);
    const relayUrl = `adena://relay/${'a'.repeat(64)}#response=x`;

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

  it('opens only a BROWSABLE target on Android and reports whether one opened', async () => {
    const openURL = jest.spyOn(Linking, 'openURL');

    Platform.OS = 'android';
    expect(await openDappCallback(CALLBACK)).toBe(true);
    expect(native.openBrowsable).toHaveBeenCalledWith(CALLBACK, false, null);
    expect(openURL).not.toHaveBeenCalled();

    native.openBrowsable.mockResolvedValueOnce(false);
    expect(await openDappCallback(CALLBACK)).toBe(false);

    // A signed answer reviewed without a warning: native opens https only in the default browser.
    expect(await openDappCallback(CALLBACK, true)).toBe(true);
    expect(native.openBrowsable).toHaveBeenLastCalledWith(CALLBACK, true, null);

    // A connect answer: native opens it only in the browser its session is bound to.
    expect(await openDappCallback(CALLBACK, true, 'com.android.chrome')).toBe(true);
    expect(native.openBrowsable).toHaveBeenLastCalledWith(CALLBACK, true, 'com.android.chrome');
  });

  it('does not hand a pinned answer to whatever app claims a scheme on iOS', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);

    Platform.OS = 'ios';
    expect(await openDappCallback('exampleapp://cb#response=x', true)).toBe(false);
    expect(openURL).not.toHaveBeenCalled();
    expect(await openDappCallback(CALLBACK, true)).toBe(true);
    expect(openURL).toHaveBeenCalledWith(CALLBACK);
  });

  it('opens the URL directly on iOS and reports a missing handler', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);

    Platform.OS = 'ios';
    expect(await openDappCallback(CALLBACK)).toBe(true);
    expect(openURL).toHaveBeenCalledWith(CALLBACK);

    openURL.mockRejectedValueOnce(new Error('no handler'));
    expect(await openDappCallback(CALLBACK)).toBe(false);
  });
});
