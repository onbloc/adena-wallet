import { Platform } from 'react-native';

import { isAnswerPinned } from '../../../src/deeplink/callback-delivery';
import { relayCallbackUrl } from '../../../src/relay/relay-protocol';

const mockNative: { current: { canOpenInPackage: jest.Mock } | null } = { current: null };

jest.mock('../../../src/native/NativeAdenaInjectSheet', () => ({
  __esModule: true,
  get default() {
    return mockNative.current;
  },
}));

const APP = 'dscheme://cb';
const HTTPS = 'https://dapp.example.com/cb';

describe('isAnswerPinned', () => {
  const os = Platform.OS;

  const onAndroid = (api: number): void => {
    Platform.OS = 'android';
    jest.spyOn(Platform, 'Version', 'get').mockReturnValue(api);
  };

  beforeEach(() => {
    mockNative.current = { canOpenInPackage: jest.fn(() => true) };
  });

  afterEach(() => {
    Platform.OS = os;
    jest.restoreAllMocks();
  });

  it('pins relay answers on every platform', () => {
    expect(isAnswerPinned({ callbackUrl: relayCallbackUrl('a'.repeat(64)) })).toBe(true);
    onAndroid(24);
    expect(isAnswerPinned({ callbackUrl: relayCallbackUrl('a'.repeat(64)) })).toBe(true);
  });

  it('pins https on iOS, where only the domain\'s app or a browser opens a universal link', () => {
    expect(isAnswerPinned({ callbackUrl: HTTPS })).toBe(true);
    expect(mockNative.current!.canOpenInPackage).not.toHaveBeenCalled();
  });

  it('pins Android https on any API level only when the launching package opens it itself', () => {
    // A user-chosen handler may open https without App Links verification, also on Android 12+.
    onAndroid(34);
    expect(isAnswerPinned({ callbackUrl: HTTPS })).toBe(false);
    expect(isAnswerPinned({ callbackUrl: 'HTTPS://dapp.example.com/cb', callerPackage: 'com.android.chrome' })).toBe(true);
    expect(mockNative.current!.canOpenInPackage).toHaveBeenCalledWith('HTTPS://dapp.example.com/cb', 'com.android.chrome');

    // Not confirmed, e.g. package visibility hides the launcher.
    mockNative.current!.canOpenInPackage.mockReturnValue(false);
    expect(isAnswerPinned({ callbackUrl: HTTPS, callerPackage: 'com.example.dapp' })).toBe(false);
    onAndroid(30);
    expect(isAnswerPinned({ callbackUrl: HTTPS, callerPackage: 'com.example.dapp' })).toBe(false);
  });

  it('never pins an app scheme on iOS', () => {
    expect(isAnswerPinned({ callbackUrl: APP, callerPackage: 'com.example.dapp' })).toBe(false);
    expect(mockNative.current!.canOpenInPackage).not.toHaveBeenCalled();
  });

  it('pins an Android app scheme only when the launching package opens it itself', () => {
    onAndroid(34);
    expect(isAnswerPinned({ callbackUrl: APP, callerPackage: 'com.example.dapp' })).toBe(true);
    expect(mockNative.current!.canOpenInPackage).toHaveBeenCalledWith(APP, 'com.example.dapp');

    // A browser or Custom Tab launched the request; the scheme belongs to some other app.
    mockNative.current!.canOpenInPackage.mockReturnValue(false);
    expect(isAnswerPinned({ callbackUrl: APP, callerPackage: 'com.android.chrome' })).toBe(false);
  });

  it('does not pin an Android app scheme without a launcher, a native module or a callback', () => {
    onAndroid(34);
    expect(isAnswerPinned({ callbackUrl: APP })).toBe(false);
    expect(isAnswerPinned({ callerPackage: 'com.example.dapp' })).toBe(false);
    expect(mockNative.current!.canOpenInPackage).not.toHaveBeenCalled();

    mockNative.current = null;
    expect(isAnswerPinned({ callbackUrl: APP, callerPackage: 'com.example.dapp' })).toBe(false);
  });

  it('fails closed when the native check throws', () => {
    onAndroid(34);
    mockNative.current!.canOpenInPackage.mockImplementation(() => {
      throw new Error('boom');
    });
    expect(isAnswerPinned({ callbackUrl: APP, callerPackage: 'com.example.dapp' })).toBe(false);
  });
});
