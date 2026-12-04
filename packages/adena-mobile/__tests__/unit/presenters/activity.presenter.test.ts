import { AmountTone } from '../../../src/components/view-models';
import { Activity, ActivityDirection, ActivityStatus, ActivityType } from '../../../src/domain/activity';
import { ChainFamily, Network } from '../../../src/domain/network';
import { Token, TokenType } from '../../../src/domain/token';
import {
  activityIcon,
  activityNetworkLabel,
  activityTimeLabel,
  dateSectionTitle,
  findActivityToken,
  formatActivityAmount,
  formatDateTime,
  formatLongDateTime,
  groupActivities,
  toActivityDetail,
  toActivitySectionViews,
  toActivityView,
} from '../../../src/presenters/activity.presenter';

const GNOT: Token = { id: 'ugnot', networkId: 'n', family: ChainFamily.GNO, type: TokenType.NATIVE, name: 'Gno', symbol: 'GNOT', decimals: 6, denom: 'ugnot', isNative: true };
const FOO: Token = { id: 'gno.land/r/demo/foo.FOO', networkId: 'n', family: ChainFamily.GNO, type: TokenType.GRC20, name: 'Foo', symbol: 'FOO', decimals: 4, pkgPath: 'gno.land/r/demo/foo', isNative: false };
const DECOY: Token = { ...FOO, id: 'decoy', type: TokenType.NATIVE, symbol: 'DECOY' };
const TOKENS = [GNOT, FOO];

const local = (y: number, m: number, d: number, h = 12, min = 0): string => new Date(y, m - 1, d, h, min).toISOString();

const activity = (overrides: Partial<Activity> = {}): Activity => ({
  hash: 'h1',
  type: ActivityType.TRANSFER,
  title: 'Sent',
  status: ActivityStatus.SUCCESS,
  direction: ActivityDirection.OUT,
  amount: { value: '1500000', denom: 'ugnot' },
  from: 'g1from000000000000000000000000000000000',
  to: 'g1to00000000000000000000000000000000000z',
  timestamp: local(2024, 3, 5, 9, 7),
  ...overrides,
});

describe('findActivityToken', () => {
  it('matches by id, denom, then GRC20 package path', () => {
    expect(findActivityToken('ugnot', TOKENS)).toBe(GNOT);
    expect(findActivityToken('gno.land/r/demo/foo.FOO', TOKENS)).toBe(FOO);
    expect(findActivityToken('gno.land/r/demo/foo', TOKENS)).toBe(FOO);
    expect(findActivityToken('ugnot', [{ ...GNOT, id: 'other' }])?.id).toBe('other');
  });

  it('ignores package paths on non-GRC20 tokens', () => {
    expect(findActivityToken('gno.land/r/demo/foo', [DECOY])).toBeUndefined();
    expect(findActivityToken('x', [])).toBeUndefined();
  });
});

describe('formatActivityAmount', () => {
  it('formats known tokens', () => {
    expect(formatActivityAmount({ value: '1500000', denom: 'ugnot' }, TOKENS)).toBe('1.5 GNOT');
    expect(formatActivityAmount({ value: '12345', denom: 'gno.land/r/demo/foo' }, TOKENS)).toBe('1.2345 FOO');
  });

  it('marks amounts of unknown denoms as raw base units with the last path segment', () => {
    expect(formatActivityAmount({ value: '1000000', denom: 'gno.land/r/demo/bar' }, TOKENS)).toBe('1000000 bar (raw)');
    expect(formatActivityAmount({ value: '7', denom: 'uatom' }, [])).toBe('7 uatom (raw)');
    expect(formatActivityAmount({ value: '7', denom: '' }, [])).toBe('7 (raw)');
  });

  it('keeps NFT counts plain', () => {
    expect(formatActivityAmount({ value: '7', denom: 'gno.land/r/demo/nft' }, TOKENS, true)).toBe('7 nft');
  });
});

describe('formatDateTime', () => {
  it('formats local date and time with zero padding', () => {
    expect(formatDateTime(local(2024, 3, 5, 9, 7))).toBe('2024-03-05 09:07');
    expect(formatDateTime(local(2024, 12, 31, 23, 59))).toBe('2024-12-31 23:59');
  });

  it.each([undefined, '', 'not a date'])('returns undefined for %p', (value) => {
    expect(formatDateTime(value)).toBeUndefined();
  });
});

describe('dateSectionTitle', () => {
  const now = new Date(2024, 2, 10, 0, 30);

  it('names today and yesterday', () => {
    expect(dateSectionTitle(local(2024, 3, 10, 23, 59), now)).toBe('Today');
    expect(dateSectionTitle(local(2024, 3, 9, 0, 0), now)).toBe('Yesterday');
  });

  it('groups older and future dates by month, with the year outside the current one', () => {
    expect(dateSectionTitle(local(2024, 3, 8), now)).toBe('March');
    expect(dateSectionTitle(local(2024, 3, 11), now)).toBe('March');
    expect(dateSectionTitle(local(2024, 1, 20), now)).toBe('January');
    expect(dateSectionTitle(local(2023, 7, 16), now)).toBe('July 2023');
  });

  it('handles missing and invalid dates', () => {
    expect(dateSectionTitle(undefined, now)).toBe('Unknown date');
    expect(dateSectionTitle('garbage', now)).toBe('Unknown date');
  });

  it('defaults now to the current time', () => {
    expect(dateSectionTitle(new Date().toISOString())).toBe('Today');
  });
});

describe('formatLongDateTime', () => {
  it('formats the month name and a 12-hour clock', () => {
    expect(formatLongDateTime(local(2024, 11, 8, 13, 42))).toBe('November 8, 2024 1:42 PM');
    expect(formatLongDateTime(local(2024, 1, 2, 0, 5))).toBe('January 2, 2024 12:05 AM');
    expect(formatLongDateTime(local(2024, 1, 2, 12, 0))).toBe('January 2, 2024 12:00 PM');
  });

  it.each([undefined, 'garbage'])('returns undefined for %p', (value) => {
    expect(formatLongDateTime(value)).toBeUndefined();
  });
});

describe('activityTimeLabel', () => {
  const now = new Date(2024, 2, 10, 15, 30);

  it('is relative today', () => {
    expect(activityTimeLabel(local(2024, 3, 10, 15, 30), now)).toBe('now');
    expect(activityTimeLabel(local(2024, 3, 10, 15, 25), now)).toBe('5m');
    expect(activityTimeLabel(local(2024, 3, 10, 12, 0), now)).toBe('3h');
  });

  it('shows the short date on other days', () => {
    expect(activityTimeLabel(local(2024, 3, 9, 23, 0), now)).toBe('Mar 9');
    expect(activityTimeLabel(local(2023, 7, 16), now)).toBe('Jul 16');
  });

  it('returns undefined without a date', () => {
    expect(activityTimeLabel(undefined, now)).toBeUndefined();
  });
});

describe('toActivityView', () => {
  it('builds an outgoing transfer view', () => {
    const item = activity();

    expect(toActivityView(item, TOKENS, new Date(2024, 2, 10))).toEqual({
      key: 'h1',
      title: 'Sent',
      description: 'To: g1to00...00000z',
      amountLabel: '-1.5 GNOT',
      tone: AmountTone.DEFAULT,
      statusLabel: 'Confirmed',
      dateLabel: '2024-03-05 09:07',
      summary: '1.5 GNOT to g1to00...00000z',
      timeLabel: 'Mar 5',
      extraInfo: undefined,
      activity: item,
    });
  });

  it('builds an incoming transfer view', () => {
    const view = toActivityView(activity({ direction: ActivityDirection.IN }), TOKENS);

    expect(view.description).toBe('From: g1from000000000000000000000000000000000');
    expect(view.summary).toBe('1.5 GNOT from g1from000000000000000000000000000000000');
    expect(view.amountLabel).toBe('+1.5 GNOT');
    expect(view.tone).toBe(AmountTone.POSITIVE);
  });

  it('uses no sign for direction NONE and typeName for non-transfers', () => {
    const view = toActivityView(activity({ type: ActivityType.CONTRACT_CALL, typeName: 'Swap', direction: ActivityDirection.NONE, extraInfo: '+1' }), TOKENS);

    expect(view.description).toBe('Swap');
    expect(view.summary).toBeUndefined();
    expect(view.amountLabel).toBe('1.5 GNOT');
    expect(view.extraInfo).toBe('+1');
  });

  it('falls back to typeName when a transfer has no counterparty', () => {
    expect(toActivityView(activity({ to: undefined, typeName: 'Transfer' }), TOKENS).description).toBe('Transfer');
  });

  it.each([undefined, { value: '', denom: 'ugnot' }, { value: '0', denom: 'ugnot' }])('omits the amount for %p', (amount) => {
    expect(toActivityView(activity({ amount }), TOKENS).amountLabel).toBeUndefined();
  });

  it('mutes failed activities', () => {
    const view = toActivityView(activity({ status: ActivityStatus.FAIL, direction: ActivityDirection.IN, timestamp: undefined }), TOKENS);

    expect(view.tone).toBe(AmountTone.MUTED);
    expect(view.statusLabel).toBe('Failed');
    expect(view.dateLabel).toBeUndefined();
  });

  it('does not show an unlisted token amount as whole tokens', () => {
    expect(toActivityView(activity({ amount: { value: '1000000', denom: 'gno.land/r/demo/bar' } }), TOKENS).amountLabel).toBe('-1000000 bar (raw)');
    expect(toActivityView(activity({ type: ActivityType.TRANSFER_GRC721, amount: { value: '1', denom: 'gno.land/r/demo/nft' } }), TOKENS).amountLabel).toBe('-1 nft');
  });
});

describe('groupActivities', () => {
  const now = new Date(2024, 2, 10, 12);

  it('groups by section title in input order', () => {
    const sections = groupActivities([
      activity({ hash: 'a', timestamp: local(2024, 3, 10) }),
      activity({ hash: 'b', timestamp: local(2024, 3, 9) }),
      activity({ hash: 'c', timestamp: local(2024, 3, 10, 1) }),
      activity({ hash: 'd', timestamp: undefined }),
    ], TOKENS, now);

    expect(sections.map(section => [section.title, section.items.map(item => item.key)])).toEqual([
      ['Today', ['a', 'c']],
      ['Yesterday', ['b']],
      ['Unknown date', ['d']],
    ]);
  });

  it('returns no sections for no activities', () => {
    expect(groupActivities([], TOKENS)).toEqual([]);
  });
});

describe('activityNetworkLabel', () => {
  it('joins chain and network names', () => {
    expect(activityNetworkLabel({ chainName: 'Gno.land', networkName: 'Mainnet' } as Network)).toBe('Gno.land Mainnet');
  });
});

describe('toActivitySectionViews', () => {
  it('maps items to list views with icons', () => {
    const types = [ActivityType.TRANSFER, ActivityType.TRANSFER_GRC721, ActivityType.ADD_PACKAGE, ActivityType.CONTRACT_CALL, ActivityType.MULTI_CONTRACT_CALL];
    const items = types.map((type, index) => toActivityView(activity({ hash: String(index), type, status: index === 0 ? ActivityStatus.FAIL : ActivityStatus.SUCCESS, extraInfo: 'x' }), TOKENS));
    const [section] = toActivitySectionViews([{ title: 'Today', items }]);

    expect(section.title).toBe('Today');
    expect(section.items.map(item => item.icon)).toEqual(['send', 'send', 'plus', 'link', 'link']);
    expect(section.items[0]).toEqual({
      key: '0',
      title: 'Sent',
      description: 'To: g1to00...00000z',
      amountLabel: '-1.5 GNOT',
      tone: AmountTone.MUTED,
      failed: true,
      extraInfo: 'x',
      icon: 'send',
      summary: '1.5 GNOT to g1to00...00000z',
      timeLabel: items[0].timeLabel,
    });
    expect(section.items[1].failed).toBe(false);
  });

  it('picks transfer icons by direction', () => {
    expect(activityIcon(activity({ direction: ActivityDirection.IN }))).toBe('receive');
    expect(activityIcon(activity({ direction: ActivityDirection.OUT }))).toBe('send');
    expect(activityIcon(activity({ direction: ActivityDirection.NONE }))).toBe('swap');
    expect(activityIcon(activity({ type: ActivityType.CONTRACT_CALL, direction: ActivityDirection.OUT }))).toBe('link');
  });

  it('maps empty input', () => {
    expect(toActivitySectionViews([])).toEqual([]);
  });
});

describe('toActivityDetail', () => {
  const network = { id: 'gnoland-1', family: ChainFamily.GNO, chainId: 'gnoland-1', networkName: 'Gno.land Mainnet', apiUrl: 'https://api.test' } as Network;
  const FROM = 'g1from0000000000000000000000000000000000f';
  const TO = 'g1to00000000000000000000000000000000000t';
  const HASH = 'a'.repeat(64);
  const sent = activity({
    hash: HASH,
    typeName: 'Sent',
    title: 'Sent',
    from: FROM,
    to: TO,
    height: 1840188,
    networkFee: { value: '1030', denom: 'ugnot' },
    timestamp: local(2026, 11, 26, 15, 27),
  });

  it('leads with the counterparty and the transaction on its explorer, and keeps the rest behind Show more', () => {
    const detail = toActivityDetail(sent, TOKENS, network);

    expect(detail).toMatchObject({ title: 'Sent', amountLabel: '1.5 GNOT', status: 'Confirmed', icon: 'send', dateLabel: 'November 26, 2026 3:27 PM', hash: HASH, explorerName: 'Gnoscan' });
    expect(detail.rows.map(row => row.label)).toEqual(['To', 'Network cost', 'Transaction']);
    expect(detail.rows[0]).toEqual({ label: 'To', value: 'g1to00...00000t', copy: { value: TO, label: 'Copy to address' } });
    expect(detail.rows[1].value).toBe('0.00103 GNOT');
    expect(detail.rows[2]).toMatchObject({ value: 'aaaaaa...aaaaaa', open: { label: 'View on Gnoscan' } });
    expect(detail.rows[2].open?.url).toContain(`txhash=${HASH}`);
    expect(detail.moreRows.map(row => row.label)).toEqual(['Type', 'From', 'Network', 'Block', 'Submitted on']);
    expect(detail.explorerUrl).toContain(`txhash=${HASH}`);
  });

  it('puts the sender first for an incoming transfer', () => {
    const detail = toActivityDetail({ ...sent, direction: ActivityDirection.IN }, TOKENS, network);

    expect(detail.icon).toBe('receive');
    expect(detail.rows[0]).toMatchObject({ label: 'From', copy: { value: FROM } });
    expect(detail.moreRows.map(row => row.label)).toContain('To');
  });

  it('offers to copy the hash when the network has no explorer link', () => {
    const detail = toActivityDetail(sent, TOKENS, { ...network, family: ChainFamily.COSMOS, linkUrl: undefined });

    expect(detail.explorerUrl).toBeUndefined();
    expect(detail.rows.at(-1)).toMatchObject({ label: 'Transaction', copy: { value: HASH, label: 'Copy transaction hash', message: 'Transaction hash copied' } });
  });

  it('leaves out what a transaction has no data for, and marks a failure', () => {
    const detail = toActivityDetail(activity({ status: ActivityStatus.FAIL, from: undefined, to: undefined, networkFee: undefined, height: undefined, timestamp: undefined, amount: undefined, extraInfo: '+2', title: 'Approve' }), TOKENS, network);

    expect(detail).toMatchObject({ title: 'Approve +2', status: 'Failed', amountLabel: undefined, dateLabel: undefined });
    expect(detail.rows.map(row => row.label)).toEqual(['Transaction']);
    expect(detail.moreRows.map(row => row.label)).toEqual(['Type', 'Network', 'Submitted on']);
    expect(detail.moreRows.at(-1)?.value).toBe('-');
  });
});
