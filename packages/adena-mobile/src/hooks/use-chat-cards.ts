import { useMemo } from 'react';

import { ChatAssetOwner, ChatMessageView } from '../components/view-models';
import { Activity } from '../domain/activity';
import { AiLookupCard, AiRanking } from '../domain/ai';
import { NftCollection, NftItem } from '../domain/nft';
import { groupActivities, toActivitySectionViews } from '../presenters/activity.presenter';
import { toChatTransaction } from '../presenters/chat.presenter';
import { activityNotices, balanceNotices, nftNotices } from '../presenters/chat-notices.presenter';
import { useTokenListQuery } from '../queries/token.queries';
import { ChatBalanceSet, useChatBalances } from './use-chat-balances';
import { useChatLookups } from './use-chat-lookups';
import { ChatNftSet, useChatNfts } from './use-chat-nfts';
import { useChatRankings } from './use-chat-rankings';
import { WalletSnapshot } from './use-wallet-snapshot';

// What the lookups of each reply returned, keyed by the reply's message id.
export interface ChatCardSets {
  nfts: Record<string, ChatNftSet>;
  balances: Record<string, ChatBalanceSet>;
  activities: Record<string, { address?: string; activities: Activity[]; partial?: boolean }>;
  transactions: Record<string, Activity>;
  // GnoSwap order and liquidity lookups.
  lookups: Record<string, AiLookupCard>;
  // Chain trend rankings.
  rankings: Record<string, AiRanking>;
}

export const EMPTY_CARD_SETS: ChatCardSets = { nfts: {}, balances: {}, activities: {}, transactions: {}, lookups: {}, rankings: {} };

// Draws what the assistant's lookups returned as the app does: balances like the token list, NFTs like the NFT tab,
// transactions like the Activity tab. The live chat and a past conversation draw their cards the same way.
export const useChatCards = (
  wallet: WalletSnapshot,
  sets: ChatCardSets,
): {
  cards: Record<string, Partial<ChatMessageView>>;
  resolveNft: (key: string) => { collection: NftCollection; item: NftItem } | undefined;
  tokenIdOf: (key: string) => string | undefined;
  // Looks in the card of that message only: the same transaction reads differently from each side.
  findActivity: (messageId: string, hash: string) => Activity | undefined;
} => {
  const { account, network } = wallet;
  const nfts = useChatNfts(network, wallet.address, sets.nfts);
  const balances = useChatBalances(account, network, wallet.address, sets.balances);
  const tokens = useTokenListQuery(account, network).data;
  const lookups = useChatLookups(wallet, sets.lookups);
  const rankings = useChatRankings(account, network, sets.rankings);

  const cards = useMemo(() => {
    // The wallet's account name for its own address, the address alone otherwise.
    const ownerOf = (address: string): ChatAssetOwner => ({ address, name: address.toLowerCase() === wallet.address.toLowerCase() ? account?.name : undefined });
    const ids = new Set([...Object.keys(sets.nfts), ...Object.keys(sets.balances), ...Object.keys(sets.activities), ...Object.keys(sets.transactions), ...Object.keys(sets.lookups), ...Object.keys(sets.rankings)]);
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
        assetsOpenKeys: balanceViews?.openKeys,
        assetsOwner: balanceViews?.owner,
        activities: activitySet && toActivitySectionViews(groupActivities(activitySet.activities, tokens ?? [])),
        activitiesOwner: activitySet?.address ? ownerOf(activitySet.address) : undefined,
        transaction: transaction && toChatTransaction(transaction, tokens ?? [], network),
        lookup: lookups[id],
        ranking: rankings[id],
        notices: [...balanceNotices(sets.balances[id]), ...nftNotices(nftSet), ...activityNotices(activitySet)],
      };
    }

    return result;
  }, [sets, nfts.views, balances.views, lookups, rankings, tokens, network, account?.name, wallet.address]);

  return {
    cards,
    resolveNft: nfts.resolve,
    tokenIdOf: balances.tokenIdOf,
    findActivity: (messageId, hash) => [...(sets.activities[messageId]?.activities ?? []), ...(sets.transactions[messageId] ? [sets.transactions[messageId]] : [])].find(item => item.hash === hash),
  };
};
