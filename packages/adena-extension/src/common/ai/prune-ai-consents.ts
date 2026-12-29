import { getWalletFundingAddress } from '@common/utils/account-address';
import { Account } from 'adena-module';

import { aiUnsupportedReason } from './ai-config';
import { getAiSettings, keepAiConsents } from './ai-settings';
import { clearAiTokensWithoutConsent } from './ai-token-store';

/** The addresses that an account which can use the AI has. */
export const aiAddresses = (accounts: readonly Account[], addressPrefix: string): Promise<string[]> =>
  Promise.all(accounts
    .filter(account => aiUnsupportedReason(account) === null)
    .map(account => getWalletFundingAddress(account, addressPrefix)));

/**
 * Consent is per address, so it lasts only while an account that can use the AI has that
 * address. A sign-in goes with it.
 */
export const pruneAiConsents = async (accounts: readonly Account[], addressPrefix: string): Promise<void> => {
  await keepAiConsents(() => aiAddresses(accounts, addressPrefix));
  await clearAiTokensWithoutConsent();
};

/**
 * The same before a save, so an address that comes back is asked again, also when dropping its
 * consent with its account failed. Rejects only when the save would give that consent an account.
 */
export const pruneAiConsentsBeforeSave = async (
  saved: readonly Account[],
  next: readonly Account[],
  addressPrefix: string,
): Promise<void> => {
  try {
    await pruneAiConsents(saved, addressPrefix);
  }
  catch (error) {
    const held = await aiAddresses(saved, addressPrefix);
    const added = (await aiAddresses(next, addressPrefix)).filter(address => !held.includes(address));
    if (added.length > 0) {
      const { consents } = await getAiSettings();
      if (added.some(address => consents.includes(address))) throw error;
    }
    console.warn(error);
  }
};
