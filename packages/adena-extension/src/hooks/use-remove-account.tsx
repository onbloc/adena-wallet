import { removeAccountConsent } from '@common/ai/remove-account-consent';
import { SESSIONS_QUERY_KEY } from '@hooks/use-sessions';
import { useQueryClient } from '@tanstack/react-query';
import { Account, isSessionAccount } from 'adena-module';

import { useChain } from './use-chain';
import { useAdenaContext, useWalletContext } from './use-context';
import { useCurrentAccount } from './use-current-account';

export const useRemoveAccount = (): {
  availRemoveAccount: () => Promise<boolean>;
  removeAccount: (account: Account) => Promise<boolean>;
} => {
  const { wallet, updateWallet } = useWalletContext();
  const { sessionRepository } = useAdenaContext();
  const { changeCurrentAccount } = useCurrentAccount();
  const queryClient = useQueryClient();
  const chain = useChain();

  const availRemoveAccount = async (): Promise<boolean> => {
    const accounts = wallet?.accounts ?? [];
    return accounts.length > 1;
  };

  const removeAccount = async (account: Account): Promise<boolean> => {
    if (!wallet) {
      return false;
    }
    const clone = wallet.clone();
    clone.removeAccount(account);
    const nextAccount = clone.accounts[clone.accounts.length - 1];
    // Removing the wallet's last account leaves nothing to switch to. Callers
    // must reset the wallet instead (see `availRemoveAccount`); bail out rather
    // than dereference an undefined account.
    if (!nextAccount) {
      return false;
    }
    clone.currentAccountId = nextAccount.id;
    await changeCurrentAccount(nextAccount);
    await updateWallet(clone);
    // Only once the account is gone. A failure here must not look like a failed removal.
    await removeAccountConsent(account, clone.accounts, chain.bech32Prefix).catch(console.warn);

    if (isSessionAccount(account)) {
      const sessionAddr = await account.getAddress('g').catch(() => null);
      if (sessionAddr) {
        await sessionRepository.remove(sessionAddr).catch(() => undefined);
        await queryClient.invalidateQueries({ queryKey: [SESSIONS_QUERY_KEY] });
      }
    }
    return true;
  };

  return { availRemoveAccount, removeAccount };
};
