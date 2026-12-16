import type { ChatBalanceSet } from '../hooks/use-chat-balances';
import { formatLongDateTime } from './activity.presenter';

// What a lookup card leaves out is said under it, since the reply's own words are not shown beside a card that repeats them.
export const balanceNotices = (set?: ChatBalanceSet): string[] => {
  const locked = set?.assets.filter(asset => asset.vesting) ?? [];
  const symbols = locked.map(asset => asset.symbol).join(', ');
  const until = formatLongDateTime(locked.find(asset => asset.vesting?.endTime)?.vesting?.endTime);

  return [
    ...(set?.partial ? ['Some balances are not shown.'] : []),
    ...(locked.length ? [`Part of the ${symbols} balance may be locked${until ? ` until ${until}` : ''}.`] : []),
  ];
};

export const nftNotices = (set?: { partial?: boolean }): string[] => (set?.partial ? ['Some NFTs are not shown.'] : []);

export const activityNotices = (set?: { partial?: boolean }): string[] => (set?.partial ? ['Older transactions are not shown.'] : []);
