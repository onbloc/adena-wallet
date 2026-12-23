import { LOGIN_PURPOSE, type LoginContent, type WalletIdentity } from '@adena-wallet/ai-sdk';
import { Account } from 'adena-module';

/** Thrown instead of signing when a Ledger login was not started from its button. */
export class DeviceLoginRequiredError extends Error {
  constructor() {
    super('Confirm the sign-in on your Ledger');
    this.name = 'DeviceLoginRequiredError';
  }
}

/** The wallet signs nothing here but a login for this extension and this account. */
export const assertLoginContent = (
  content: LoginContent,
  identity: WalletIdentity,
  origin: string,
): void => {
  if (
    content.purpose !== LOGIN_PURPOSE
    || content.origin !== origin
    || content.chainId !== identity.chainId
    || content.signer !== identity.signer
    || !content.data
  ) {
    throw new Error('The sign-in request does not match this wallet');
  }
};

/** The selected account comes first: two accounts can share an address. */
export const findSigningAccount = async (
  accounts: readonly Account[],
  current: Account | null,
  signer: string,
): Promise<Account> => {
  const candidates = current ? [current, ...accounts.filter(({ id }) => id !== current.id)] : accounts;
  for (const account of candidates) {
    const address = await account.getAddress('g').catch(() => null);
    if (address === signer) return account;
  }
  throw new Error('No account in this wallet has the sign-in address');
};
