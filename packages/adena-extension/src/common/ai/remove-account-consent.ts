import { getWalletFundingAddress } from '@common/utils/account-address';
import { Account } from 'adena-module';

import { aiUnsupportedReason } from './ai-config';
import { removeAiConsent } from './ai-settings';

/** Consent is per address, so it stays while another account that can use the AI has that address. */
export const removeAccountConsent = async (
  removed: Account,
  remaining: readonly Account[],
  addressPrefix: string,
): Promise<void> => {
  const address = await getWalletFundingAddress(removed, addressPrefix);
  const kept = await Promise.all(remaining
    .filter(account => aiUnsupportedReason(account) === null)
    .map(account => getWalletFundingAddress(account, addressPrefix)));
  if (!kept.includes(address)) await removeAiConsent(address);
};
