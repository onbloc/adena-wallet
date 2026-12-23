import { Account, isAirgapAccount, isLedgerAccount, isMultisigAccount, isSessionAccount } from 'adena-module';

/** Networks the AI service can answer for and sign in to. */
export const AI_CHAIN_IDS: readonly string[] = ['gnoland-1', 'onyx-1', 'dev.gnoswap'];

/** Empty when the build has no valid AI service, which hides the whole feature. */
export const parseAiServiceUrl = (value: string | undefined): string => {
  try {
    const url = new URL(value ?? '');
    const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    return url.protocol === 'https:' || (url.protocol === 'http:' && isLocal) ? url.origin : '';
  }
  catch {
    return '';
  }
};

export const AI_SERVICE_URL = parseAiServiceUrl(process.env.ADENA_AI_SERVICE_URL);

/** Why the account cannot use AI mode, or null when it can. */
export const aiUnsupportedReason = (account: Account | null): string | null => {
  if (!account) return null;
  if (isSessionAccount(account)) return 'AI mode is not available for session accounts yet';
  if (isAirgapAccount(account)) return 'AI mode is not available for airgap accounts';
  if (isMultisigAccount(account)) return 'AI mode is not available for multisig accounts';
  return null;
};

/** A Ledger login needs the device, so it only starts from a button. */
export const needsDeviceLogin = (account: Account | null): boolean =>
  account !== null && isLedgerAccount(account);
