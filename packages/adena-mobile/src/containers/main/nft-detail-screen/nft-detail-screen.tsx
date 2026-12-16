import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement } from 'react';

import { NftDetailPage } from '../../../components/pages';
import { isWatchAccount } from '../../../domain/account';
import { useSendDraftPin } from '../../../hooks/use-send-draft-pin';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { useNftMetadataQuery, useNftTokenUriQuery } from '../../../queries/nft.queries';
import { formatAddress } from '../../../utils/address';

export const NftDetailScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'NftDetail'>): ReactElement => {
  const { collection, item, ownerAddress } = route.params;
  // Opened from Search highlights rather than from someone's holdings.
  const fromCollection = Boolean(route.params.viewOnly);
  const viewOnly = fromCollection || Boolean(ownerAddress);
  const { account, network } = useWalletSnapshot();
  // The item was listed for this network and account; its realm path exists on other Gno networks too.
  const sendPin = useSendDraftPin(navigation, route.key, network, account);
  const uri = useNftTokenUriQuery(network, item.packagePath, item.nftId, collection.supportsTokenUri);
  const metadata = useNftMetadataQuery(network, item.packagePath, item.nftId, collection.supportsMetadata);
  const meta = metadata.data;

  // Details open from the collection page, so return to it instead of stacking another copy.
  const handleOpenCollection = (): void => navigation.popTo('NftCollection', fromCollection ? { collection, allItems: true } : { collection, ownerAddress });

  const handleSend = (): void => {
    if (sendPin.isAbandoned()) {
      sendPin.leave('canceled');
      return;
    }

    navigation.navigate('SendNft', { collection, item });
  };

  return (
    <NftDetailPage
      name={meta?.name ?? `${item.name} #${item.nftId}`}
      collectionName={collection.name}
      collectionDescription={collection.packagePath}
      imageUri={uri.data ?? meta?.image}
      imageLoading={collection.supportsTokenUri && uri.isPending}
      description={meta?.description}
      rows={[
        { label: 'Token ID', value: item.nftId },
        { label: 'Network', value: network.networkName },
        ...(viewOnly && !ownerAddress ? [] : [{ label: 'Owned by', value: ownerAddress ? formatAddress(ownerAddress) : account?.name ?? '-' }]),
      ]}
      traits={(meta?.attributes ?? []).map(attribute => ({ label: attribute.traitType, value: attribute.value }))}
      onOpenCollection={handleOpenCollection}
      onSend={viewOnly || isWatchAccount(account) ? undefined : handleSend}
      onBack={navigation.goBack}
    />
  );
};
