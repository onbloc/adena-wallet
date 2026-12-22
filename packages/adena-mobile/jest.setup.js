const { webcrypto } = require('crypto');
const { TextDecoder, TextEncoder } = require('util');

if (!globalThis.crypto) {
  globalThis.crypto = webcrypto;
}

if (!globalThis.crypto.getRandomValues) {
  globalThis.crypto.getRandomValues = webcrypto.getRandomValues.bind(webcrypto);
}

globalThis.TextEncoder = globalThis.TextEncoder || TextEncoder;
globalThis.TextDecoder = globalThis.TextDecoder || TextDecoder;

jest.mock('react-native-keychain', () => ({}));
// Follows Date.now so fake timers drive it; tests spy on it to move the two clocks apart.
jest.mock('./src/native/NativeAdenaMonotonicClock', () => ({
  __esModule: true,
  default: { elapsedRealtimeMs: () => Date.now(), bootId: () => 'jest-boot' },
}));
jest.mock('@react-native-clipboard/clipboard', () => ({ setString: jest.fn(), getString: jest.fn(async () => '') }));
jest.mock('lucide-react-native', () => new Proxy({}, { get: () => () => null }));
jest.mock('react-native-haptic-feedback', () => ({ trigger: jest.fn() }));
jest.mock('react-native-image-picker', () => ({ launchImageLibrary: jest.fn(), launchCamera: jest.fn() }));
jest.mock('react-native-nitro-image', () => ({ loadImage: jest.fn() }));
// No Bluetooth in tests: Ledger tests inject a fake LedgerTransportFactory or the hw-transport-mocker instead.
jest.mock('react-native-ble-plx', () => ({
  BleManager: jest.fn(() => ({ state: async () => 'PoweredOff', onStateChange: () => ({ remove: () => undefined }) })),
  State: { Unknown: 'Unknown', Resetting: 'Resetting', Unsupported: 'Unsupported', Unauthorized: 'Unauthorized', PoweredOff: 'PoweredOff', PoweredOn: 'PoweredOn' },
}));
jest.mock('@ledgerhq/react-native-hw-transport-ble', () => ({
  __esModule: true,
  default: {
    listen: jest.fn(() => ({ unsubscribe: jest.fn() })),
    open: jest.fn(async () => {
      throw new Error('No Ledger in tests');
    }),
    disconnectDevice: jest.fn(async () => undefined),
  },
}));
// No Firebase app in tests: push resolves to unavailable.
jest.mock('@react-native-firebase/app', () => ({ getApps: () => [] }));
jest.mock('@react-native-firebase/app-check', () => ({}));
jest.mock('@react-native-firebase/messaging', () => ({ AuthorizationStatus: { NOT_DETERMINED: -1, DENIED: 0, AUTHORIZED: 1, PROVISIONAL: 2, EPHEMERAL: 3 } }));
// Tests never reach the real push/relay servers: debug builds would otherwise pick the dev ones.
jest.mock('./src/config/servers.json', () => ({
  dev: { notificationApiBase: '', relayUrl: '' },
  prd: { notificationApiBase: '', relayUrl: '' },
}));
// Suites approve as soon as a request is shown; the approval delay has its own tests with the real value.
jest.mock('./src/config/app', () => {
  const actual = jest.requireActual('./src/config/app');

  return { ...actual, APP_CONFIG: { ...actual.APP_CONFIG, dappApproveDelayMs: 0 } };
});
