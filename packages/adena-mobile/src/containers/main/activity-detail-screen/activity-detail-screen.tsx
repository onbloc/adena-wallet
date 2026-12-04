import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement } from 'react';
import { Linking } from 'react-native';

import { ActivityDetailPage } from '../../../components/pages';
import { AmountTone } from '../../../components/view-models';
import { useCopyToClipboard } from '../../../hooks/use-copy-to-clipboard';
import { useWalletAssets } from '../../../hooks/use-wallet-assets';
import { MainStackParamList } from '../../../navigation/types';
import { toActivityDetail } from '../../../presenters/activity.presenter';
import { useToastStore } from '../../../stores/toast.store';

export const ActivityDetailScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'ActivityDetail'>): ReactElement => {
  const { activity } = route.params;
  const { allTokens, network } = useWalletAssets();
  const copy = useCopyToClipboard();
  const showToast = useToastStore(state => state.show);
  const detail = toActivityDetail(activity, allTokens, network);
  const { explorerUrl } = detail;

  const handleOpenExplorer = (url: string): void => {
    Linking.openURL(url).catch(() => showToast(`Couldn’t open ${detail.explorerName}`, 'error'));
  };

  return (
    <ActivityDetailPage
      title={detail.title}
      amountLabel={detail.amountLabel}
      amountColor={detail.tone === AmountTone.POSITIVE ? 'success' : detail.tone === AmountTone.MUTED ? 'disabled' : 'primary'}
      status={detail.status}
      rows={detail.rows.map(row => ({
        label: row.label,
        value: row.value,
        onCopy: row.copy ? (): void => copy(row.copy!.value, row.copy!.message) : undefined,
        copyLabel: row.copy?.label,
      }))}
      onOpenExplorer={explorerUrl ? (): void => handleOpenExplorer(explorerUrl) : undefined}
      explorerName={detail.explorerName}
      onBack={navigation.goBack}
    />
  );
};
