import { GnoSocialWalletProvider } from '@adena-wallet/sdk';
import { withPopupWindowGuard } from '@common/utils/popup-window-guard';
import { requestSocialPrivateKey } from '@common/utils/social-login';
import useAppNavigate from '@hooks/use-app-navigate';
import { useAdenaContext } from '@hooks/use-context';
import { useCurrentAccount } from '@hooks/use-current-account';
import { pendingWalletStore } from '@services/wallet/pending-wallet-store';
import { WALLET_REPLACED_MESSAGE } from '@services/wallet/wallet';
import { RoutePath } from '@types';
import {
  AdenaWallet,
  arrayToHex,
  SingleAccount,
  Web3AuthKeyring,
  Web3AuthKeyringType,
} from 'adena-module';
import { useCallback } from 'react';

/** Tells whether the login attempt that started this work still owns the flow. */
export type IsCurrentRequest = () => boolean;

/** Why a social login ended on the failure step. */
export type SocialLoginFailType = 'DEFAULT' | 'DUPLICATE_ACCOUNT' | 'WALLET_REPLACED';

export class DuplicateSocialAccountError extends Error {
  constructor() {
    super('This account has already been added to the wallet.');
    this.name = 'DuplicateSocialAccountError';
  }
}

/** The wallet this page holds was reset and set up again elsewhere; only a reload helps. */
export class WalletReplacedError extends Error {
  constructor() {
    super(WALLET_REPLACED_MESSAGE);
    this.name = 'WalletReplacedError';
  }
}

export function toSocialLoginFailType(error: unknown): SocialLoginFailType {
  if (error instanceof DuplicateSocialAccountError) return 'DUPLICATE_ACCOUNT';
  return error instanceof WalletReplacedError ? 'WALLET_REPLACED' : 'DEFAULT';
}

export type UseSocialLoginAccountReturn = {
  connectWithProvider: (
    provider: GnoSocialWalletProvider,
    keyringType: Web3AuthKeyringType,
    isCurrentRequest: IsCurrentRequest,
  ) => Promise<void>;
};

// Every await here can outlive the screen that started it, so the attempt is
// re-checked after each one.
const useSocialLoginAccount = (): UseSocialLoginAccountReturn => {
  const { walletService } = useAdenaContext();
  const { navigate } = useAppNavigate();
  const { showCurrentAccount } = useCurrentAccount();

  const addAccount = useCallback(
    async (
      privateKey: string,
      keyringType: Web3AuthKeyringType,
      isCurrentRequest: IsCurrentRequest,
    ) => {
      const web3AuthKeyring = await Web3AuthKeyring.fromPrivateKeyStr(privateKey, keyringType);
      const account = await SingleAccount.createBy(web3AuthKeyring, 'Account');
      if (!isCurrentRequest()) {
        return;
      }

      type Rejection = 'canceled' | 'duplicate';
      const { rejected, selected } = await walletService.mutateWallet<Rejection>((latest) => {
        // Last point where nothing has been written yet.
        if (!isCurrentRequest()) {
          return { rejected: 'canceled' };
        }

        // The same social account always derives the same key.
        const publicKey = arrayToHex(account.publicKey);
        const alreadyAdded = latest.accounts.some(
          storedAccount => arrayToHex(storedAccount.publicKey) === publicKey,
        );
        if (alreadyAdded) {
          return { rejected: 'duplicate' };
        }

        account.index = latest.lastAccountIndex + 1;
        account.name = latest.nextAccountName;
        latest.addAccount(account);
        latest.addKeyring(web3AuthKeyring);
        return { selected: account };
      });
      if (rejected === 'duplicate') {
        throw new DuplicateSocialAccountError();
      }
      if (rejected === 'wallet-replaced') {
        throw new WalletReplacedError();
      }
      if (!selected) {
        return;
      }

      // Only after the save, which stored it as the current account.
      showCurrentAccount(selected);
      if (!isCurrentRequest()) {
        return;
      }

      navigate(RoutePath.WebAccountAddedComplete);
    },
    [navigate, walletService, showCurrentAccount],
  );

  const createWallet = useCallback(
    async (
      privateKey: string,
      keyringType: Web3AuthKeyringType,
      isCurrentRequest: IsCurrentRequest,
    ) => {
      const createdWallet = await AdenaWallet.createByWeb3Auth(privateKey, keyringType);
      if (!isCurrentRequest()) {
        // Nothing staged it, so zeroize the keyring buffers here.
        createdWallet.destroy();
        return;
      }

      pendingWalletStore.set(createdWallet);
      navigate(RoutePath.WebCreatePassword);
    },
    [navigate],
  );

  const connectAccount = useCallback(
    async (
      privateKey: string,
      keyringType: Web3AuthKeyringType,
      isCurrentRequest: IsCurrentRequest,
    ) => {
      const existWallet = await walletService.existsWallet();
      if (!isCurrentRequest()) {
        return;
      }

      if (existWallet) {
        await addAccount(privateKey, keyringType, isCurrentRequest);
        return;
      }
      await createWallet(privateKey, keyringType, isCurrentRequest);
    },
    [walletService, addAccount, createWallet],
  );

  const connectWithProvider = useCallback(
    async (
      provider: GnoSocialWalletProvider,
      keyringType: Web3AuthKeyringType,
      isCurrentRequest: IsCurrentRequest,
    ) => {
      // The SDK opens its login popup through `window.open` on this page, so
      // guarding the reference it hands back is enough to keep the whole flow
      // working where the browser discards a torn-down popup. See
      // `withPopupWindowGuard`.
      const connected = await withPopupWindowGuard(() => provider.connect());

      // The popup outlives the screen that opened it, so a request the user
      // canceled - or one superseded by a retry - must not commit an account.
      if (!isCurrentRequest()) {
        await provider.disconnect().catch(() => false);
        return;
      }

      if (!connected) {
        throw new Error('Failed to connect the social login provider.');
      }

      let privateKey: string;
      try {
        privateKey = await requestSocialPrivateKey(provider);
      }
      finally {
        // The key now lives in the wallet's vault; the session is not kept.
        await provider.disconnect().catch(() => false);
      }

      if (!isCurrentRequest()) {
        return;
      }

      await connectAccount(privateKey, keyringType, isCurrentRequest);
    },
    [connectAccount],
  );

  return {
    connectWithProvider,
  };
};

export default useSocialLoginAccount;
