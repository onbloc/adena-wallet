import { getWalletFundingAddress, selectBalanceAddress } from '@common/utils/account-address';
import { isRevokedSessionAccount } from '@common/utils/account-session';
import { WalletState } from '@states';
import { useQuery } from '@tanstack/react-query';
import { Account } from 'adena-module';
import { useAtom } from 'jotai';
import { useCallback } from 'react';

import { useChain } from './use-chain';
import { useAdenaContext, useWalletContext } from './use-context';
import { useSessions } from './use-sessions';

export const useCurrentAccount = (): {
  currentAccount: Account | null;
  currentAddress: string | null;
  currentFundingAddress: string | null;
  currentBalanceAddress: string | null;
  getCurrentAddress: (prefix?: string) => Promise<string | null>;
  changeCurrentAccount: (changedAccount: Account) => Promise<boolean>;
  showCurrentAccount: (account: Account) => void;
} => {
  const [currentAccount, setCurrentAccount] = useAtom(WalletState.currentAccount);
  const { accountService } = useAdenaContext();
  const { wallet } = useWalletContext();
  const chain = useChain();
  const { sessions } = useSessions();

  const getCurrentAddress = useCallback(
    async (prefix?: string) => {
      if (!currentAccount) {
        return null;
      }
      return await currentAccount.getAddress(prefix ?? chain.bech32Prefix);
    },
    [currentAccount],
  );

  // The background tells connected dApps about the change (see account-change-notifier).
  const changeCurrentAccount = async (changedAccount: Account): Promise<boolean> => {
    if (!wallet) {
      return false;
    }
    // A removal elsewhere may have taken it meanwhile; the screen keeps what is stored.
    if (!(await accountService.changeCurrentAccount(changedAccount))) {
      return false;
    }
    setCurrentAccount(changedAccount);
    return true;
  };

  /** For an account the wallet save already stored as current. */
  const showCurrentAccount = (account: Account): void => setCurrentAccount(account);

  const { data: currentAddress } = useQuery<string | null>({
    queryKey: ['currentAddress', currentAccount, chain.bech32Prefix],

    queryFn: async () => {
      if (!currentAccount) {
        return null;
      }
      const address = await currentAccount.getAddress(chain.bech32Prefix);
      return address;
    },

    enabled: currentAccount !== null,
  });

  const sessionRevoked = isRevokedSessionAccount(currentAccount, currentAddress, sessions);

  // Address that wallet funding flows must use: send from_address/caller,
  // deposit/QR, copy-to-clipboard. For SessionAccount this resolves to the
  // master address; for other accounts it equals `currentAddress`.
  //
  // This stays the master address even while revoked: the master is still the
  // account a deposit belongs to, and the sign path forces caller=master
  // regardless of what the UI passes in.
  const { data: currentFundingAddress } = useQuery<string | null>({
    queryKey: ['currentFundingAddress', currentAccount, chain.bech32Prefix],

    queryFn: async () => {
      if (!currentAccount) {
        return null;
      }
      return getWalletFundingAddress(currentAccount, chain.bech32Prefix);
    },

    enabled: currentAccount !== null,
  });

  // Address whose balance the wallet displays. See `selectBalanceAddress` for
  // the policy; the account list applies the same one.
  const currentBalanceAddress = selectBalanceAddress(
    currentAddress ?? null,
    currentFundingAddress ?? null,
    sessionRevoked,
  );

  return {
    currentAccount,
    currentAddress: currentAddress || null,
    currentFundingAddress: currentFundingAddress || null,
    currentBalanceAddress,
    getCurrentAddress,
    changeCurrentAccount,
    showCurrentAccount,
  };
};
