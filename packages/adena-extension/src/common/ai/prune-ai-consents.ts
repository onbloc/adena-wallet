import { getWalletFundingAddress } from '@common/utils/account-address';
import { Account } from 'adena-module';

import { aiUnsupportedReason } from './ai-config';
import { keepAiConsents } from './ai-settings';

/** Consent is per address, so it lasts only while an account that can use the AI has that address. */
export const pruneAiConsents = (accounts: readonly Account[], addressPrefix: string): Promise<void> =>
  keepAiConsents(() => Promise.all(accounts
    .filter(account => aiUnsupportedReason(account) === null)
    .map(account => getWalletFundingAddress(account, addressPrefix))));
