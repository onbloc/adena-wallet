import { LOGIN_PURPOSE, type LoginContent, type WalletIdentity } from '@adena-wallet/ai-sdk';
import { Account } from 'adena-module';

import { isAiAllowed } from './ai-settings';
import { isWalletUnlocked } from './ai-token-store';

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

/** What the wallet has selected, as stored for every window. */
export interface SelectedWallet {
  walletService: { reload: () => void };
  accountService: { getCurrentAccountId: () => Promise<string> };
  chainService: { getCurrentNetwork: () => Promise<{ chainId: string; rpcUrl: string }> };
}

export const readSelection = async ({
  walletService,
  accountService,
  chainService,
}: SelectedWallet): Promise<{ accountId: string; network: { chainId: string; rpcUrl: string } }> => {
  // This window's copy lags another window's write until its change event arrives.
  walletService.reload();
  // The network first: it loads the network list, and the account is read right after.
  const network = await chainService.getCurrentNetwork();
  const accountId = await accountService.getCurrentAccountId();
  return { accountId, network };
};

/**
 * Whether a login may be signed or sent now. AI settings are read first and the
 * wallet last, so that the caller awaits nothing between that and what follows.
 */
export const mayLogin = async (
  identity: WalletIdentity,
  accountId: string,
  wallet: SelectedWallet,
): Promise<boolean> => {
  if (!(await isAiAllowed(identity.owner))) return false;
  const selected = await readSelection(wallet);
  return selected.accountId === accountId && selected.network.chainId === identity.chainId && isWalletUnlocked();
};
