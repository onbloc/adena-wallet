import { WalletResponseFailureType, WalletResponseRejectType } from '@adena-wallet/sdk';
import { InjectionMessage, InjectionMessageInstance } from '@inject/message';
import { LedgerError } from 'adena-module';

// The answer for a Ledger error that retrying cannot fix, or null to retry
// (locked device, app closed, transport hiccup).
export function toTerminalLedgerFailure(
  error: unknown,
  responseKey: string | undefined,
): InjectionMessage | null {
  if (!(error instanceof LedgerError)) {
    return null;
  }
  switch (error.kind) {
    case 'UserRejected':
      return InjectionMessageInstance.failure(WalletResponseRejectType.SIGN_REJECTED, {}, responseKey);
    case 'AccountMismatch':
      return InjectionMessageInstance.failure(
        WalletResponseFailureType.ACCOUNT_MISMATCH,
        { error: error.message },
        responseKey,
      );
    case 'DataRejected':
      return InjectionMessageInstance.failure(
        WalletResponseFailureType.UNSUPPORTED_TYPE,
        { error: `Ledger cannot sign this message: ${error.message}` },
        responseKey,
      );
    default:
      return null;
  }
}
