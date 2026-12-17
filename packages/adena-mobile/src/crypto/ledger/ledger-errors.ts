import { AppError, AppErrorCode } from '../../core/errors';

// Port of adena-module's ledger-errors plus the Bluetooth failures only the mobile transport has.
export const LedgerErrorKind = {
  BLUETOOTH_OFF: 'BluetoothOff',
  BLUETOOTH_UNSUPPORTED: 'BluetoothUnsupported',
  PERMISSION_DENIED: 'PermissionDenied',
  NO_DEVICE: 'NoDevice',
  PAIRING_FAILED: 'PairingFailed',
  // The phone and the Ledger no longer share a pairing (e.g. it was removed on the device).
  PAIRING_REMOVED: 'PairingRemoved',
  DISCONNECTED: 'Disconnected',
  DEVICE_LOCKED: 'DeviceLocked',
  APP_NOT_OPEN: 'AppNotOpen',
  APP_OUTDATED: 'AppOutdated',
  USER_REJECTED: 'UserRejected',
  DATA_REJECTED: 'DataRejected',
  ACCOUNT_MISMATCH: 'AccountMismatch',
  // The user cancelled in Adena; nothing was signed.
  CANCELLED: 'Cancelled',
  TIMEOUT: 'Timeout',
  // Another request is still open on the device.
  BUSY: 'Busy',
  // Signing is not possible here, e.g. in the Android overlay or on a non-Gno chain.
  UNAVAILABLE: 'Unavailable',
  UNKNOWN: 'Unknown',
} as const;

export type LedgerErrorKind = (typeof LedgerErrorKind)[keyof typeof LedgerErrorKind];

export const LEDGER_ERROR_MESSAGES: Record<LedgerErrorKind, string> = {
  BluetoothOff: 'Turn on Bluetooth to connect your Ledger.',
  BluetoothUnsupported: 'This device does not support Bluetooth LE, which Ledger needs.',
  PermissionDenied: 'Allow Adena to use Bluetooth in Settings to connect your Ledger.',
  NoDevice: 'No Ledger found. Turn on your Ledger, unlock it and keep it close to your phone.',
  PairingFailed: 'Pairing with your Ledger failed. Confirm the pairing code on both devices and try again.',
  PairingRemoved: 'Your Ledger is no longer paired. Remove it from your phone\'s Bluetooth settings and connect again.',
  Disconnected: 'Your Ledger disconnected. Nothing was signed. Try again.',
  DeviceLocked: 'Unlock your Ledger with its PIN and try again.',
  AppNotOpen: 'Open the Cosmos app on your Ledger and try again.',
  AppOutdated: 'Update the Cosmos app on your Ledger with Ledger Live and try again.',
  UserRejected: 'The request was rejected on your Ledger.',
  DataRejected: 'Your Ledger could not read this request, so it cannot be signed with Ledger.',
  AccountMismatch: 'The connected Ledger does not hold this account. Connect the Ledger you added it from.',
  Cancelled: 'Ledger signing was cancelled. Nothing was signed.',
  Timeout: 'Your Ledger did not respond in time. Nothing was signed. Try again.',
  Busy: 'Your Ledger is busy with another request. Finish or reject it on the device and try again.',
  Unavailable: 'Ledger signing is not available here.',
  Unknown: 'Something went wrong with your Ledger. Try again.',
};

// Retrying the same request can succeed once the user fixes the cause; the rest are final for this request.
const RETRYABLE: ReadonlySet<LedgerErrorKind> = new Set<LedgerErrorKind>([
  LedgerErrorKind.BLUETOOTH_OFF,
  LedgerErrorKind.NO_DEVICE,
  LedgerErrorKind.PAIRING_FAILED,
  LedgerErrorKind.DISCONNECTED,
  LedgerErrorKind.DEVICE_LOCKED,
  LedgerErrorKind.APP_NOT_OPEN,
  LedgerErrorKind.CANCELLED,
  LedgerErrorKind.TIMEOUT,
  LedgerErrorKind.BUSY,
  LedgerErrorKind.UNKNOWN,
]);

export class LedgerError extends AppError {
  readonly kind: LedgerErrorKind;

  constructor(kind: LedgerErrorKind, message: string = LEDGER_ERROR_MESSAGES[kind], options?: { cause?: unknown }) {
    // A rejection on the device answers a dApp like a rejection in Adena.
    super(kind === LedgerErrorKind.USER_REJECTED ? AppErrorCode.USER_REJECTED : AppErrorCode.LEDGER_ERROR, message, options);
    this.name = 'LedgerError';
    this.kind = kind;
    Object.setPrototypeOf(this, LedgerError.prototype);
  }

  get retryable(): boolean {
    return RETRYABLE.has(this.kind);
  }
}

export const isLedgerError = (error: unknown, kind?: LedgerErrorKind): error is LedgerError =>
  error instanceof LedgerError && (kind === undefined || error.kind === kind);

// Ledger / BOLOS status words. Reference: https://developers.ledger.com/docs/device-app/develop/references/status-words
const STATUS_TO_KIND: Record<number, LedgerErrorKind> = {
  0x5515: LedgerErrorKind.DEVICE_LOCKED,
  0x6b0c: LedgerErrorKind.DEVICE_LOCKED,
  0x6511: LedgerErrorKind.APP_NOT_OPEN,
  0x6e00: LedgerErrorKind.APP_NOT_OPEN,
  0x6e01: LedgerErrorKind.APP_NOT_OPEN,
  0x6985: LedgerErrorKind.USER_REJECTED,
  0x6986: LedgerErrorKind.USER_REJECTED,
  // The app refused to parse or buffer the payload; the same bytes never succeed.
  0x6984: LedgerErrorKind.DATA_REJECTED,
  0x6988: LedgerErrorKind.DATA_REJECTED,
  0x6804: LedgerErrorKind.TIMEOUT,
};

// @ledgerhq/errors and react-native-ble-plx failures, matched by name so app code needs neither package.
const NAME_TO_KIND: Record<string, LedgerErrorKind> = {
  LockedDeviceError: LedgerErrorKind.DEVICE_LOCKED,
  PeerRemovedPairing: LedgerErrorKind.PAIRING_REMOVED,
  PairingFailed: LedgerErrorKind.PAIRING_FAILED,
  DisconnectedDevice: LedgerErrorKind.DISCONNECTED,
  DisconnectedDeviceDuringOperation: LedgerErrorKind.DISCONNECTED,
  CantOpenDevice: LedgerErrorKind.NO_DEVICE,
  BluetoothRequired: LedgerErrorKind.BLUETOOTH_OFF,
  TransportRaceCondition: LedgerErrorKind.BUSY,
  TransportExchangeTimeoutError: LedgerErrorKind.TIMEOUT,
  TimeoutError: LedgerErrorKind.TIMEOUT,
};

const coerceNumber = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

const extractStatus = (error: unknown): number | undefined => {
  if (error === null || typeof error !== 'object') {
    return undefined;
  }

  const record = error as Record<string, unknown>;

  return coerceNumber(record.statusCode) ?? coerceNumber(record.returnCode) ?? coerceNumber(record.return_code) ?? coerceNumber(record.status);
};

const extractText = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message;
  }

  if (typeof error === 'string') {
    return error;
  }

  if (error !== null && typeof error === 'object') {
    const candidate = (error as Record<string, unknown>).message;

    return typeof candidate === 'string' ? candidate : '';
  }

  return '';
};

// User-facing message per kind; the device or transport text is kept only as the cause.
export const classifyLedgerError = (error: unknown): LedgerError => {
  if (error instanceof LedgerError) {
    return error;
  }

  const status = extractStatus(error);

  if (status !== undefined && STATUS_TO_KIND[status]) {
    return new LedgerError(STATUS_TO_KIND[status], undefined, { cause: error });
  }

  const name = error !== null && typeof error === 'object' ? (error as { name?: unknown }).name : undefined;

  if (typeof name === 'string' && NAME_TO_KIND[name]) {
    return new LedgerError(NAME_TO_KIND[name], undefined, { cause: error });
  }

  const text = extractText(error).toLowerCase();
  const kind = text.includes('locked device') || text.includes('device is locked') || text.includes('device locked')
    ? LedgerErrorKind.DEVICE_LOCKED
    : text.includes('app does not seem to be open') || text.includes('application is not open') || text.includes('open the cosmos app')
      ? LedgerErrorKind.APP_NOT_OPEN
      : text.includes('denied by the user') || text.includes('rejected by user') || text.includes('user rejected')
        ? LedgerErrorKind.USER_REJECTED
        : text.includes('peer removed pairing')
          ? LedgerErrorKind.PAIRING_REMOVED
          : text.includes('pairing')
            ? LedgerErrorKind.PAIRING_FAILED
            : text.includes('timeout') || text.includes('timed out')
              ? LedgerErrorKind.TIMEOUT
              : text.includes('disconnect') || text.includes('not connected') || text.includes('was cancelled') || text.includes('device not found')
                ? LedgerErrorKind.DISCONNECTED
                : LedgerErrorKind.UNKNOWN;

  return new LedgerError(kind, undefined, { cause: error });
};
