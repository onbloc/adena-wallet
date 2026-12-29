import { SESSIONS_QUERY_KEY } from '@hooks/use-sessions';
import { useQueryClient } from '@tanstack/react-query';
import { Account, isSessionAccount } from 'adena-module';

import { useAdenaContext, useWalletContext } from './use-context';
import { useCurrentAccount } from './use-current-account';

/** Anything but `removed` left the wallet as it was. `last` is for a reset to remove. */
export type RemoveAccountResult = 'removed' | 'last' | 'list-changed' | 'wallet-replaced';

export const useRemoveAccount = (): {
  availRemoveAccount: () => Promise<boolean>;
  removeAccount: (account: Account) => Promise<RemoveAccountResult>;
} => {
  const { wallet } = useWalletContext();
  const { walletService, sessionRepository } = useAdenaContext();
  const { showCurrentAccount } = useCurrentAccount();
  const queryClient = useQueryClient();

  const availRemoveAccount = async (): Promise<boolean> => {
    const accounts = wallet?.accounts ?? [];
    return accounts.length > 1;
  };

  const removeAccount = async (account: Account): Promise<RemoveAccountResult> => {
    // Without the wallet on screen there is no telling whether this is its last account.
    if (!wallet) {
      return 'list-changed';
    }
    const { rejected, selected } = await walletService.removeAccount(account.id, wallet.accounts.length === 1);
    if (rejected && rejected !== 'not-found') {
      return rejected;
    }
    if (selected) {
      showCurrentAccount(selected);
    }

    // Already removed by another window, which also took care of the metadata.
    if (!rejected && isSessionAccount(account)) {
      const sessionAddr = await account.getAddress('g').catch(() => null);
      if (sessionAddr) {
        await sessionRepository.remove(sessionAddr).catch(() => undefined);
        await queryClient.invalidateQueries({ queryKey: [SESSIONS_QUERY_KEY] });
      }
    }
    return 'removed';
  };

  return { availRemoveAccount, removeAccount };
};
