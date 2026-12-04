import { useMemo } from 'react';

import { ChatAssetOwner, ChatMessageView } from '../components/view-models';
import { Activity, ActivityType } from '../domain/activity';
import { NftCollection, NftItem } from '../domain/nft';
import { groupActivities, toActivityDetail, toActivitySectionViews } from '../presenters/activity.presenter';
import { useTokenListQuery } from '../queries/token.queries';
import { ChatBalanceSet, useChatBalances } from './use-chat-balances';
import { ChatNftSet, useChatNfts } from './use-chat-nfts';
import { WalletSnapshot } from './use-wallet-snapshot';

// What the lookups of each reply returned, keyed by the reply's message id.
export interface ChatCardSets {
  nfts: Record<string, ChatNftSet>;
  balances: Record<string, ChatBalanceSet>;
  activities: Record<string, { address?: string; activities: Activity[] }>;
  transactions: Record<string, Activity>;
}

// Draws what the assistant's lookups returned as the app does: balances like the token list, NFTs like the NFT tab,
// transactions like the Activity tab. The live chat and a past conversation draw their cards the same way.
export const useChatCards = (
  wallet: WalletSnapshot,
  sets: ChatCardSets,
): {
  cards: Record<string, Partial<ChatMessageView>>;
  resolveNft: (key: string) => { collection: NftCollection; item: NftItem } | undefined;
  tokenIdOf: (key: string) => string | undefined;
  findActivity: (hash: string) => Activity | undefined;
} => {
  const { account, network } = wallet;
  const nfts = useChatNfts(network, wallet.address, sets.nfts);
  const balances = useChatBalances(account, network, wallet.address, sets.balances);
  const tokens = useTokenListQuery(account, network).data;

  const cards = useMemo(() => {
    // The wallet's account name for its own address, the address alone otherwise.
    const ownerOf = (address: string): ChatAssetOwner => ({ address, name: address.toLowerCase() === wallet.address.toLowerCase() ? account?.name : undefined });
    const ids = new Set([...Object.keys(sets.nfts), ...Object.keys(sets.balances), ...Object.keys(sets.activities), ...Object.keys(sets.transactions)]);
    const result: Record<string, Partial<ChatMessageView>> = {};

    for (const id of ids) {
      const nftSet = sets.nfts[id];
      const balanceViews = balances.views[id];
      const activitySet = sets.activities[id];
      const transaction = sets.transactions[id];

      result[id] = {
        nfts: nfts.views[id]?.cards,
        nftsMore: nfts.views[id]?.more,
        nftsOwner: nftSet && ownerOf(nftSet.address),
        assets: balanceViews?.items,
        assetsOpenable: balanceViews?.openable,
        assetsOwner: balanceViews?.owner,
        activities: activitySet && toActivitySectionViews(groupActivities(activitySet.activities, tokens ?? [])),
        activitiesOwner: activitySet?.address ? ownerOf(activitySet.address) : undefined,
        transaction: transaction && {
          ...toActivityDetail(transaction, tokens ?? [], network),
          // A transfer says what it was; a call does not say which function it called, so it carries no title.
          title: transaction.type === ActivityType.TRANSFER ? transaction.title : undefined,
        },
      };
    }

    return result;
  }, [sets, nfts.views, balances.views, tokens, network, account?.name, wallet.address]);

  return {
    cards,
    resolveNft: nfts.resolve,
    tokenIdOf: balances.tokenIdOf,
    findActivity: hash => Object.values(sets.activities).flatMap(set => set.activities).find(item => item.hash === hash),
  };
};
