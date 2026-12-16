import { ActivityItemView, ActivitySectionView, AmountTone } from '../components/view-models';
import { Activity, ActivityAmount, ActivityDirection, ActivityStatus, ActivityType, isExchangeActivity } from '../domain/activity';
import { Network } from '../domain/network';
import { Page } from '../domain/nft';
import { Token, TokenType } from '../domain/token';
import { formatAddress } from '../utils/address';
import { formatTokenAmount } from '../utils/amount';

export interface ActivityView {
  key: string;
  title: string;
  description?: string;
  amountLabel?: string;
  tone: AmountTone;
  statusLabel: 'Confirmed' | 'Failed';
  dateLabel?: string;
  // List subtitle carrying the amount, e.g. "1.5 GNOT to g1jg8m...fvsqf5"; only for transfers.
  summary?: string;
  // Right-hand list time: "5m" or "3h" today, otherwise "Mar 8".
  timeLabel?: string;
  extraInfo?: string;
  activity: Activity;
}

export interface ActivitySection {
  title: string;
  items: ActivityView[];
}

// Same lookup as the extension: native denom or GRC20 registry key first, then the realm
// path, because history only carries the package path in `amount.denom`.
export const findActivityToken = (denom: string, tokens: Token[]): Token | undefined =>
  tokens.find(item => item.id === denom || item.denom === denom)
  ?? tokens.find(item => item.type === TokenType.GRC20 && item.pkgPath === denom);

// Resolves a raw amount to "1.5 GNOT". Without known decimals a fungible amount is marked raw so it
// is not mistaken for whole tokens; NFT counts (`isCount`) have no decimals and stay plain.
export const formatActivityAmount = (amount: ActivityAmount, tokens: Token[], isCount = false): string => {
  const token = findActivityToken(amount.denom, tokens);

  if (!token) {
    const unit = amount.denom.split('/').pop() ?? amount.denom;

    return [amount.value, unit, isCount ? '' : '(raw)'].filter(Boolean).join(' ');
  }

  return `${formatTokenAmount(amount.value, token.decimals)} ${token.symbol}`;
};

const pad = (value: number): string => String(value).padStart(2, '0');

export const formatDateTime = (iso?: string): string | undefined => {
  if (!iso) {
    return undefined;
  }

  const date = new Date(iso);

  if (Number.isNaN(date.getTime())) {
    return undefined;
  }

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const parseDate = (iso?: string): Date | undefined => {
  if (!iso) {
    return undefined;
  }

  const date = new Date(iso);

  return Number.isNaN(date.getTime()) ? undefined : date;
};

const dayStart = (value: Date): number => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();

const daysBetween = (now: Date, date: Date): number => Math.round((dayStart(now) - dayStart(date)) / 86_400_000);

// Today and Yesterday, then one section per month; the year is added outside the current one.
export const dateSectionTitle = (iso: string | undefined, now: Date = new Date()): string => {
  const date = parseDate(iso);

  if (!date) {
    return 'Unknown date';
  }

  const diffDays = daysBetween(now, date);

  if (diffDays === 0) return 'Today';

  if (diffDays === 1) return 'Yesterday';

  const month = MONTHS[date.getMonth()];

  return date.getFullYear() === now.getFullYear() ? month : `${month} ${date.getFullYear()}`;
};

const monthDayYearTime = (iso: string | undefined, month: (date: Date) => string, separator = ' '): string | undefined => {
  const date = parseDate(iso);

  if (!date) {
    return undefined;
  }

  const hours = date.getHours() % 12 || 12;

  return `${month(date)} ${date.getDate()}, ${date.getFullYear()}${separator}${hours}:${pad(date.getMinutes())} ${date.getHours() < 12 ? 'AM' : 'PM'}`;
};

// "November 8, 2024 1:42 PM", as on the transaction detail; a swap's detail separates the time with " · ".
export const formatLongDateTime = (iso?: string, separator?: string): string | undefined => monthDayYearTime(iso, date => MONTHS[date.getMonth()], separator);

// "Sep 18, 2026 2:29 PM", the detail's "Submitted on" row.
export const formatShortDateTime = (iso?: string): string | undefined => monthDayYearTime(iso, date => MONTHS[date.getMonth()].slice(0, 3));

export const activityTimeLabel = (iso: string | undefined, now: Date = new Date()): string | undefined => {
  const date = parseDate(iso);

  if (!date) {
    return undefined;
  }

  if (daysBetween(now, date) === 0) {
    const minutes = Math.max(0, Math.floor((now.getTime() - date.getTime()) / 60_000));

    if (minutes < 1) return 'now';

    return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h`;
  }

  return `${MONTHS[date.getMonth()].slice(0, 3)} ${date.getDate()}`;
};

// "1.5 GNOT → ~7.39 GNS" for a swap; a 1:1 wrap is exact: "1.5 GNOT → 1.5 WUGNOT".
export const swapSummary = (swap: NonNullable<Activity['swap']>, tokens: Token[], approximate = true): string =>
  `${formatActivityAmount(swap.sent, tokens)} → ${approximate ? '~' : ''}${formatActivityAmount(swap.received, tokens)}`;

export const toActivityView = (activity: Activity, tokens: Token[], now: Date = new Date()): ActivityView => {
  const counterparty = activity.direction === ActivityDirection.IN ? activity.from : activity.to;
  const hasAmount = activity.amount && activity.amount.value !== '' && activity.amount.value !== '0';
  const amount = hasAmount && activity.amount ? formatActivityAmount(activity.amount, tokens, activity.type === ActivityType.TRANSFER_GRC721) : undefined;
  const signedAmount = amount
    ? `${activity.direction === ActivityDirection.IN ? '+' : activity.direction === ActivityDirection.OUT ? '-' : ''}${amount}`
    : undefined;
  const isTransfer = activity.type === ActivityType.TRANSFER || activity.type === ActivityType.TRANSFER_GRC721;

  if (isExchangeActivity(activity.type)) {
    return {
      key: activity.hash,
      title: activity.title,
      description: activity.typeName,
      tone: activity.status === ActivityStatus.FAIL ? AmountTone.MUTED : AmountTone.DEFAULT,
      statusLabel: activity.status === ActivityStatus.SUCCESS ? 'Confirmed' : 'Failed',
      dateLabel: formatDateTime(activity.timestamp),
      summary: activity.swap ? swapSummary(activity.swap, tokens, activity.type === ActivityType.SWAP) : undefined,
      timeLabel: activityTimeLabel(activity.timestamp, now),
      activity,
    };
  }

  return {
    key: activity.hash,
    title: activity.title,
    description: activity.type === ActivityType.TRANSFER && counterparty
      ? `${activity.direction === ActivityDirection.IN ? 'From' : 'To'}: ${formatAddress(counterparty)}`
      : activity.typeName,
    amountLabel: signedAmount,
    tone: activity.status === ActivityStatus.FAIL ? AmountTone.MUTED : activity.direction === ActivityDirection.IN ? AmountTone.POSITIVE : AmountTone.DEFAULT,
    statusLabel: activity.status === ActivityStatus.SUCCESS ? 'Confirmed' : 'Failed',
    dateLabel: formatDateTime(activity.timestamp),
    summary: isTransfer && amount && counterparty
      ? `${amount} ${activity.direction === ActivityDirection.IN ? 'from' : 'to'} ${formatAddress(counterparty)}`
      : undefined,
    timeLabel: activityTimeLabel(activity.timestamp, now),
    extraInfo: activity.extraInfo,
    activity,
  };
};

export const groupActivities = (activities: Activity[], tokens: Token[], now?: Date): ActivitySection[] => {
  const sections: ActivitySection[] = [];

  for (const activity of activities) {
    const title = dateSectionTitle(activity.timestamp, now);
    const section = sections.find(item => item.title === title);
    const view = toActivityView(activity, tokens, now);

    if (section) {
      section.items.push(view);
    }
    else {
      sections.push({ title, items: [view] });
    }
  }

  return sections;
};

// "2 previous transfers" from already loaded history pages; "n+" while older pages are not loaded,
// and nothing when no history is cached or a partial history has none.
export const previousTransfersLabel = (pages: Page<Activity>[] | undefined, toAddress: string): string | undefined => {
  if (!pages || pages.length === 0) {
    return undefined;
  }

  const complete = !pages[pages.length - 1].hasNext;
  const count = pages
    .flatMap(page => page.items)
    .filter(item => item.type === ActivityType.TRANSFER && item.direction === ActivityDirection.OUT && item.status === ActivityStatus.SUCCESS && item.to === toAddress)
    .length;

  if (!complete && count === 0) {
    return undefined;
  }

  return `${count}${complete ? '' : '+'} previous transfer${count === 1 && complete ? '' : 's'}`;
};

// Latest distinct recipients of successful outgoing transfers in the loaded history, newest first.
export const recentRecipients = (pages: Page<Activity>[] | undefined, limit: number, exclude: string[] = []): string[] => {
  const recipients: string[] = [];

  for (const item of pages?.flatMap(page => page.items) ?? []) {
    if (recipients.length >= limit) {
      break;
    }

    const to = item.to;

    if (item.type === ActivityType.TRANSFER && item.direction === ActivityDirection.OUT && item.status === ActivityStatus.SUCCESS
      && to && !recipients.includes(to) && !exclude.includes(to)) {
      recipients.push(to);
    }
  }

  return recipients;
};

export const activityNetworkLabel = (network: Network): string => `${network.chainName} ${network.networkName}`;

const ACTIVITY_ICON: Record<Activity['type'], ActivityItemView['icon']> = {
  TRANSFER: 'swap',
  TRANSFER_GRC721: 'swap',
  ADD_PACKAGE: 'plus',
  CONTRACT_CALL: 'link',
  MULTI_CONTRACT_CALL: 'link',
  SWAP: 'tokenSwap',
  WRAP: 'tokenSwap',
  UNWRAP: 'tokenSwap',
};

// Transfers show their direction; everything else its type.
export const activityIcon = (activity: Activity): ActivityItemView['icon'] => {
  const transfer = activity.type === ActivityType.TRANSFER || activity.type === ActivityType.TRANSFER_GRC721;

  if (transfer && activity.direction === ActivityDirection.OUT) return 'send';

  if (transfer && activity.direction === ActivityDirection.IN) return 'receive';

  return ACTIVITY_ICON[activity.type];
};

export const toActivitySectionViews = (sections: ActivitySection[]): ActivitySectionView[] =>
  sections.map(section => ({
    title: section.title,
    items: section.items.map(item => ({
      key: item.key,
      title: item.title,
      description: item.description,
      amountLabel: item.amountLabel,
      tone: item.tone,
      failed: item.activity.status === ActivityStatus.FAIL,
      extraInfo: item.extraInfo,
      icon: activityIcon(item.activity),
      summary: item.summary,
      timeLabel: item.timeLabel,
    })),
  }));
