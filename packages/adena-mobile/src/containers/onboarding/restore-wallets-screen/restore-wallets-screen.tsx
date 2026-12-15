import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useEffect, useState } from 'react';

import { RestoreWalletOption, RestoreWalletsPage } from '../../../components/pages';
import { toErrorMessage } from '../../../core/error-message';
import { useContainer } from '../../../di/container-provider';
import { AFTER_WALLET_SETUP } from '../../../navigation/onboarding-routes';
import { OnboardingStackParamList } from '../../../navigation/types';
import { BackupContent } from '../../../security/backup-codec';
import { BackupWalletPreview, previewBackupWallets } from '../../../services/backup-wallet-preview';
import { useOnboardingStore } from '../../../stores/onboarding.store';
import { useToastStore } from '../../../stores/toast.store';
import { formatTokenAmount } from '../../../utils/amount';

const NONE: ReadonlySet<string> = new Set();

// The wallets of the decrypted backup, all picked at first; only the picked ones are restored.
export const RestoreWalletsScreen = ({ navigation }: NativeStackScreenProps<OnboardingStackParamList, 'RestoreWallets'>): ReactElement => {
  const { chainRegistry, networkService } = useContainer();
  const content = useOnboardingStore(state => state.restoreBackup);
  const setRestoreKeyringIds = useOnboardingStore(state => state.setRestoreKeyringIds);
  const showToast = useToastStore(state => state.show);
  // Keyed by the backup they were made for: one decrypted again meanwhile starts over.
  const [preview, setPreview] = useState<{ source: BackupContent; wallets: BackupWalletPreview[]; balances: Record<string, string | null> }>();
  const [unpicked, setUnpicked] = useState<{ source: BackupContent | null; ids: ReadonlySet<string> }>({ source: null, ids: NONE });
  const current = preview && preview.source === content ? preview : undefined;
  const wallets = current?.wallets;
  const unpickedIds = unpicked.source === content ? unpicked.ids : NONE;

  useEffect(() => {
    if (!content) {
      navigation.goBack();
      return;
    }

    let active = true;
    const network = networkService.getCurrentNetwork();
    const chain = chainRegistry.forNetwork(network);

    previewBackupWallets(content, chainRegistry, network).then(
      (list) => {
        if (!active) {
          return;
        }

        setPreview({ source: content, wallets: list, balances: {} });
        list.forEach(async ({ keyringId, address }) => {
          const balance = await chain.getNativeBalance(address, network).catch(() => null);

          if (active) {
            const label = balance && `${formatTokenAmount(balance.amount, balance.decimals, 6)} ${balance.symbol || network.nativeToken.symbol}`;

            setPreview(state => (state?.source === content ? { ...state, balances: { ...state.balances, [keyringId]: label } } : state));
          }
        });
      },
      (error: unknown) => {
        if (active) {
          showToast(toErrorMessage(error), 'error', { placement: 'top' });
          navigation.goBack();
        }
      },
    );

    return (): void => {
      active = false;
    };
  }, [chainRegistry, content, navigation, networkService, showToast]);

  const handleToggle = (keyringId: string): void => setUnpicked((state) => {
    const next = new Set(state.source === content ? state.ids : NONE);

    if (!next.delete(keyringId)) {
      next.add(keyringId);
    }

    return { source: content, ids: next };
  });

  const handleSubmit = (): void => {
    if (!wallets) {
      return;
    }

    const picked = wallets.filter(wallet => !unpickedIds.has(wallet.keyringId)).map(wallet => wallet.keyringId);

    if (picked.length === 0) {
      return;
    }

    // Everything picked is a full restore, which this device then tracks as its backup.
    setRestoreKeyringIds(picked.length === wallets.length ? null : picked);
    navigation.navigate(AFTER_WALLET_SETUP);
  };

  const options: RestoreWalletOption[] | undefined = wallets?.map(wallet => ({
    id: wallet.keyringId,
    name: wallet.name,
    address: wallet.address,
    balance: current && wallet.keyringId in current.balances ? current.balances[wallet.keyringId] : undefined,
    selected: !unpickedIds.has(wallet.keyringId),
  }));

  return <RestoreWalletsPage wallets={options} onToggle={handleToggle} onSubmit={handleSubmit} onBack={navigation.goBack} />;
};
