import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useState } from 'react';
import { Linking } from 'react-native';

import { ActivityDetailPage, ActivityDetailRow, ActivityDetailSwapSide } from '../../../components/pages';
import { ADENA_LINKS } from '../../../config/endpoints';
import { useContainer } from '../../../di/container-provider';
import { ActivityAmount, ActivityDirection, ActivityStatus, ActivityType, isExchangeActivity } from '../../../domain/activity';
import { tokenPriceKey } from '../../../domain/token';
import { useCopyToClipboard } from '../../../hooks/use-copy-to-clipboard';
import { useWalletAssets } from '../../../hooks/use-wallet-assets';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { activityIcon, findActivityToken, formatActivityAmount, formatLongDateTime, formatNftLabel, formatShortDateTime } from '../../../presenters/activity.presenter';
import { useActivitySwapQuery } from '../../../queries/activity.queries';
import { PriceService } from '../../../services/price.service';
import { useToastStore } from '../../../stores/toast.store';
import { formatAddress, formatHash } from '../../../utils/address';
import { explorerName, transactionExplorerUrl } from '../../../utils/explorer';
import { formatUSD } from '../../../utils/price';

const hasValue = (amount?: ActivityAmount): amount is ActivityAmount => Boolean(amount && amount.value !== '' && amount.value !== '0');

export const ActivityDetailScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'ActivityDetail'>): ReactElement => {
  const { activity, networkId } = route.params;
  const { addressBookService, accountService } = useContainer();
  const { networks, network: currentNetwork } = useWalletSnapshot();
  // The screen belongs to the network it was opened on; a removed one keeps its name but gets no explorer link.
  const listed = networks.find(item => item.id === networkId);
  const [remembered] = useState(listed);
  const network = listed ?? remembered;
  const assets = useWalletAssets(network);
  const allTokens = network ? assets.allTokens : [];
  const prices = network ? assets.prices : undefined;
  const copy = useCopyToClipboard();
  const showToast = useToastStore(state => state.show);
  const explorerUrl = listed ? transactionExplorerUrl(listed, activity.hash) : null;
  const explorer = network ? explorerName(network) : 'explorer';
  const failed = activity.status === ActivityStatus.FAIL;
  // Swaps and wraps: sent and received blocks instead of a headline amount.
  const isSwap = isExchangeActivity(activity.type);
  const isNft = activity.type === ActivityType.TRANSFER_GRC721;
  const swapQuery = useActivitySwapQuery(activity, network ?? currentNetwork, Boolean(listed));
  // Keyed by the active network while the source cannot be resolved; a disabled query still reads
  // whatever is cached under that key, so its result is unusable then, not just unfetched.
  const swap = activity.swap ?? (network ? swapQuery.data : undefined) ?? undefined;

  // USD of a history amount when its token and price are known.
  const fiatOf = (amount: ActivityAmount): string | undefined => {
    const token = findActivityToken(amount.denom, allTokens);
    const usd = token ? PriceService.valueOf(amount.value, token, prices?.[tokenPriceKey(token.id, token.networkId)]) : null;

    return usd === null ? undefined : formatUSD(usd);
  };

  // A saved contact or one of the user's wallets is shown by name.
  const nameOf = (address: string): string | undefined => addressBookService.findByAddress(address)?.name
    ?? (network && accountService.getAccounts().find(item => accountService.getAddress(item, network) === address)?.name);

  const addressRow = (label: string, address: string): ActivityDetailRow => ({
    label,
    value: nameOf(address) ?? formatAddress(address),
    onCopy: (): void => copy(address),
    copyLabel: `Copy ${label.toLowerCase()} address`,
  });

  const handleCopyHash = (): void => copy(activity.hash, 'Transaction hash copied');

  const openLink = (url: string, failure: string) => (): void => {
    Linking.openURL(url).catch(() => showToast(failure, 'error'));
  };

  const openExplorer = explorerUrl ? openLink(explorerUrl, `Couldn’t open ${explorer}`) : undefined;

  // The counterparty leads; the sender of an outgoing transfer is the user, so it waits under "Show more".
  const incoming = activity.direction === ActivityDirection.IN;
  const counterparty = incoming
    ? activity.from && addressRow('From', activity.from)
    : activity.to && addressRow('To', activity.to);
  const otherSide = incoming
    ? activity.to && addressRow('To', activity.to)
    : activity.from && addressRow('From', activity.from);

  const feeRow: ActivityDetailRow[] = activity.networkFee
    ? [{ label: 'Network fee', value: fiatOf(activity.networkFee) ?? formatActivityAmount(activity.networkFee, allTokens) }]
    : [];
  const transactionLabel = isSwap ? 'Transaction ID' : 'Transaction';
  const transactionRow: ActivityDetailRow = openExplorer
    ? { label: transactionLabel, value: formatHash(activity.hash), onOpen: openExplorer, openLabel: `View on ${explorer}` }
    : { label: transactionLabel, value: formatHash(activity.hash), onCopy: handleCopyHash, copyLabel: 'Copy transaction hash' };
  const submittedRow: ActivityDetailRow = { label: 'Submitted on', value: formatShortDateTime(activity.timestamp) ?? '-' };

  // Swaps keep Network fee, Transaction and Submitted on visible below "Show more", as in the design.
  const rows: ActivityDetailRow[] = isSwap
    ? [...feeRow, transactionRow, submittedRow]
    : [...(counterparty ? [counterparty] : []), ...feeRow, transactionRow];

  const moreRows: ActivityDetailRow[] = [
    { label: 'Type', value: activity.typeName ?? activity.title },
    ...(!isSwap && otherSide ? [otherSide] : []),
    ...(network ? [{ label: 'Network', value: network.networkName }] : []),
    ...(activity.height ? [{ label: 'Block', value: String(activity.height) }] : []),
    ...(isSwap ? [] : [submittedRow]),
  ];

  const swapSide = (amount: ActivityAmount): ActivityDetailSwapSide => ({
    label: findActivityToken(amount.denom, allTokens)?.name,
    amountLabel: formatActivityAmount(amount, allTokens),
    fiatLabel: fiatOf(amount),
  });

  const amount = hasValue(activity.amount) ? activity.amount : undefined;
  const transferToken = activity.type === ActivityType.TRANSFER && amount ? findActivityToken(amount.denom, allTokens) : undefined;

  return (
    <ActivityDetailPage
      title={activity.extraInfo ? `${activity.title} ${activity.extraInfo}` : activity.title}
      amountLabel={isNft ? formatNftLabel(activity.nft) : (amount && !isSwap ? formatActivityAmount(amount, allTokens) : undefined)}
      amountColor={failed ? 'disabled' : 'primary'}
      amountFiatLabel={amount && !isNft && !isSwap ? fiatOf(amount) : undefined}
      status={failed ? 'Failed' : 'Confirmed'}
      icon={activityIcon(activity)}
      token={transferToken ? { symbol: transferToken.symbol, localIcon: transferToken.localIcon, imageUrl: transferToken.imageUrl } : undefined}
      swap={swap ? { sent: swapSide(swap.sent), received: swapSide(swap.received) } : undefined}
      caption={activity.type === ActivityType.SWAP ? 'GnoSwap' : undefined}
      dateLabel={formatLongDateTime(activity.timestamp, isSwap ? ' · ' : undefined)}
      rows={rows}
      labelEmphasis={!isSwap}
      moreRows={moreRows}
      onCopyHash={handleCopyHash}
      onOpenExplorer={openExplorer}
      explorerName={explorer}
      onGetHelp={openLink(ADENA_LINKS.help, 'Couldn’t open the link')}
      onBack={navigation.goBack}
    />
  );
};
