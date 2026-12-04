import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement } from 'react';
import { Linking } from 'react-native';

import { ActivityDetailPage, ActivityDetailRow } from '../../../components/pages';
import { ActivityDirection, ActivityStatus, ActivityType } from '../../../domain/activity';
import { useCopyToClipboard } from '../../../hooks/use-copy-to-clipboard';
import { useWalletAssets } from '../../../hooks/use-wallet-assets';
import { MainStackParamList } from '../../../navigation/types';
import { activityIcon, formatActivityAmount, formatDateTime, formatLongDateTime } from '../../../presenters/activity.presenter';
import { useToastStore } from '../../../stores/toast.store';
import { formatAddress, formatHash } from '../../../utils/address';
import { explorerName, transactionExplorerUrl } from '../../../utils/explorer';

export const ActivityDetailScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'ActivityDetail'>): ReactElement => {
  const { activity } = route.params;
  const { allTokens, network } = useWalletAssets();
  const copy = useCopyToClipboard();
  const showToast = useToastStore(state => state.show);
  const explorerUrl = transactionExplorerUrl(network, activity.hash);
  const explorer = explorerName(network);
  const failed = activity.status === ActivityStatus.FAIL;
  const hasAmount = activity.amount && activity.amount.value !== '' && activity.amount.value !== '0';

  const addressRow = (label: string, address: string): ActivityDetailRow => ({
    label,
    value: formatAddress(address),
    onCopy: (): void => copy(address),
    copyLabel: `Copy ${label.toLowerCase()} address`,
  });

  const handleCopyHash = (): void => copy(activity.hash, 'Transaction hash copied');

  const handleOpenExplorer = (url: string): void => {
    Linking.openURL(url).catch(() => showToast(`Couldn’t open ${explorer}`, 'error'));
  };

  const openExplorer = explorerUrl ? (): void => handleOpenExplorer(explorerUrl) : undefined;

  // The counterparty leads; the sender of an outgoing transfer is the user, so it waits under "Show more".
  const incoming = activity.direction === ActivityDirection.IN;
  const counterparty = incoming
    ? activity.from && addressRow('From', activity.from)
    : activity.to && addressRow('To', activity.to);
  const otherSide = incoming
    ? activity.to && addressRow('To', activity.to)
    : activity.from && addressRow('From', activity.from);

  const rows: ActivityDetailRow[] = [
    ...(counterparty ? [counterparty] : []),
    ...(activity.networkFee ? [{ label: 'Network cost', value: formatActivityAmount(activity.networkFee, allTokens) }] : []),
    openExplorer
      ? { label: 'Transaction', value: formatHash(activity.hash), onOpen: openExplorer, openLabel: `View on ${explorer}` }
      : { label: 'Transaction', value: formatHash(activity.hash), onCopy: handleCopyHash, copyLabel: 'Copy transaction hash' },
  ];

  const moreRows: ActivityDetailRow[] = [
    { label: 'Type', value: activity.typeName ?? activity.title },
    ...(otherSide ? [otherSide] : []),
    { label: 'Network', value: network.networkName },
    ...(activity.height ? [{ label: 'Block', value: String(activity.height) }] : []),
    { label: 'Submitted on', value: formatDateTime(activity.timestamp) ?? '-' },
  ];

  return (
    <ActivityDetailPage
      title={activity.extraInfo ? `${activity.title} ${activity.extraInfo}` : activity.title}
      amountLabel={hasAmount && activity.amount ? formatActivityAmount(activity.amount, allTokens, activity.type === ActivityType.TRANSFER_GRC721) : undefined}
      amountColor={failed ? 'disabled' : 'primary'}
      status={failed ? 'Failed' : 'Confirmed'}
      icon={activityIcon(activity)}
      dateLabel={formatLongDateTime(activity.timestamp)}
      rows={rows}
      moreRows={moreRows}
      onCopyHash={handleCopyHash}
      onOpenExplorer={openExplorer}
      explorerName={explorer}
      onBack={navigation.goBack}
    />
  );
};
