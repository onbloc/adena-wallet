import { AppError, AppErrorCode, isAppError } from '../../../../src/core/errors';
import { classifyLedgerError, isLedgerError, LEDGER_ERROR_MESSAGES, LedgerError, LedgerErrorKind } from '../../../../src/crypto/ledger/ledger-errors';

const statusError = (statusCode: number) => Object.assign(new Error(`Ledger device: (0x${statusCode.toString(16)})`), { name: 'TransportStatusError', statusCode });
const named = (name: string, message = 'transport failure') => Object.assign(new Error(message), { name });

describe('LedgerError', () => {
  it('is an AppError so every screen shows its message, and keeps the cause', () => {
    const cause = new Error('boom');
    const error = new LedgerError(LedgerErrorKind.DEVICE_LOCKED, undefined, { cause });

    expect(error).toBeInstanceOf(AppError);
    expect(isAppError(error, AppErrorCode.LEDGER_ERROR)).toBe(true);
    expect(error.message).toBe(LEDGER_ERROR_MESSAGES.DeviceLocked);
    expect((error as { cause?: unknown }).cause).toBe(cause);
    expect(isLedgerError(error, LedgerErrorKind.DEVICE_LOCKED)).toBe(true);
    expect(isLedgerError(new AppError(AppErrorCode.LEDGER_ERROR))).toBe(false);
  });

  it('answers a dApp with USER_REJECTED for a rejection on the device', () => {
    expect(new LedgerError(LedgerErrorKind.USER_REJECTED).code).toBe(AppErrorCode.USER_REJECTED);
  });

  it('tells retryable failures from final ones', () => {
    expect(new LedgerError(LedgerErrorKind.DISCONNECTED).retryable).toBe(true);
    expect(new LedgerError(LedgerErrorKind.APP_NOT_OPEN).retryable).toBe(true);
    expect(new LedgerError(LedgerErrorKind.USER_REJECTED).retryable).toBe(false);
    expect(new LedgerError(LedgerErrorKind.DATA_REJECTED).retryable).toBe(false);
    expect(new LedgerError(LedgerErrorKind.ACCOUNT_MISMATCH).retryable).toBe(false);
  });
});

describe('classifyLedgerError', () => {
  it('returns a LedgerError unchanged', () => {
    const error = new LedgerError(LedgerErrorKind.TIMEOUT);

    expect(classifyLedgerError(error)).toBe(error);
  });

  it.each<[number, LedgerErrorKind]>([
    [0x5515, LedgerErrorKind.DEVICE_LOCKED],
    [0x6b0c, LedgerErrorKind.DEVICE_LOCKED],
    [0x6511, LedgerErrorKind.APP_NOT_OPEN],
    [0x6e00, LedgerErrorKind.APP_NOT_OPEN],
    [0x6e01, LedgerErrorKind.APP_NOT_OPEN],
    [0x6985, LedgerErrorKind.USER_REJECTED],
    [0x6986, LedgerErrorKind.USER_REJECTED],
    [0x6984, LedgerErrorKind.DATA_REJECTED],
    [0x6988, LedgerErrorKind.DATA_REJECTED],
    [0x6804, LedgerErrorKind.TIMEOUT],
  ])('maps status 0x%s', (status, kind) => {
    const error = classifyLedgerError(statusError(status));

    expect(error.kind).toBe(kind);
    // The device text is not shown; the cause keeps it.
    expect(error.message).toBe(LEDGER_ERROR_MESSAGES[kind]);
  });

  it('reads return_code and returnCode too', () => {
    expect(classifyLedgerError({ return_code: 0x6985 }).kind).toBe(LedgerErrorKind.USER_REJECTED);
    expect(classifyLedgerError({ returnCode: 0x5515 }).kind).toBe(LedgerErrorKind.DEVICE_LOCKED);
  });

  it.each<[string, LedgerErrorKind]>([
    ['LockedDeviceError', LedgerErrorKind.DEVICE_LOCKED],
    ['PeerRemovedPairing', LedgerErrorKind.PAIRING_REMOVED],
    ['PairingFailed', LedgerErrorKind.PAIRING_FAILED],
    ['DisconnectedDevice', LedgerErrorKind.DISCONNECTED],
    ['DisconnectedDeviceDuringOperation', LedgerErrorKind.DISCONNECTED],
    ['CantOpenDevice', LedgerErrorKind.NO_DEVICE],
    ['BluetoothRequired', LedgerErrorKind.BLUETOOTH_OFF],
    ['TransportRaceCondition', LedgerErrorKind.BUSY],
  ])('maps the transport error %s', (name, kind) => {
    expect(classifyLedgerError(named(name)).kind).toBe(kind);
  });

  it.each<[string, LedgerErrorKind]>([
    ['Please open the Cosmos app', LedgerErrorKind.APP_NOT_OPEN],
    ['device is locked', LedgerErrorKind.DEVICE_LOCKED],
    ['Transaction denied by the user', LedgerErrorKind.USER_REJECTED],
    ['Device was disconnected', LedgerErrorKind.DISCONNECTED],
    ['Operation timed out', LedgerErrorKind.TIMEOUT],
    ['Peer removed pairing information', LedgerErrorKind.PAIRING_REMOVED],
    ['something else', LedgerErrorKind.UNKNOWN],
  ])('falls back to the message %p', (message, kind) => {
    expect(classifyLedgerError(new Error(message)).kind).toBe(kind);
  });

  it('classifies non-errors as unknown', () => {
    expect(classifyLedgerError(undefined).kind).toBe(LedgerErrorKind.UNKNOWN);
    expect(classifyLedgerError('boom').kind).toBe(LedgerErrorKind.UNKNOWN);
  });
});
