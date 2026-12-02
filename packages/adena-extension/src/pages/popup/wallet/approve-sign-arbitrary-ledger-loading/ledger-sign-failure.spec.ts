import { LedgerError } from 'adena-module';

import { toTerminalLedgerFailure } from './ledger-sign-failure';

describe('toTerminalLedgerFailure', () => {
  it.each([
    ['UserRejected', 'SIGN_REJECTED'],
    ['AccountMismatch', 'ACCOUNT_MISMATCH'],
    ['DataRejected', 'UNSUPPORTED_TYPE'],
  ] as const)('answers %s with %s instead of retrying', (kind, type) => {
    const failure = toTerminalLedgerFailure(new LedgerError(kind, 'device said no'), 'key-1');
    expect(failure).toMatchObject({ status: 'failure', type, key: 'key-1' });
  });

  it.each(['DeviceLocked', 'AppNotOpen', 'Timeout', 'TransportFailed', 'Unknown'] as const)(
    'retries %s',
    (kind) => {
      expect(toTerminalLedgerFailure(new LedgerError(kind, 'retry me'), 'key-1')).toBeNull();
    },
  );

  it('retries an error that is not a LedgerError', () => {
    expect(toTerminalLedgerFailure(new Error('boom'), 'key-1')).toBeNull();
  });
});
