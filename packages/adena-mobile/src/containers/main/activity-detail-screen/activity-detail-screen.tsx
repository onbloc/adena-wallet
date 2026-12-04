import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement } from 'react';
import { Linking } from 'react-native';

import { toDetailRows } from '../../../components/molecules';
import { ActivityDetailPage } from '../../../components/pages';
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
      amountColor={detail.status === 'Failed' ? 'disabled' : 'primary'}
      status={detail.status}
      icon={detail.icon}
      dateLabel={detail.dateLabel}
      rows={toDetailRows(detail.rows, copy, handleOpenExplorer)}
      moreRows={toDetailRows(detail.moreRows, copy, handleOpenExplorer)}
      onCopyHash={(): void => copy(detail.hash, 'Transaction hash copied')}
      onOpenExplorer={explorerUrl ? (): void => handleOpenExplorer(explorerUrl) : undefined}
      explorerName={detail.explorerName}
      onBack={navigation.goBack}
    />
  );
};
