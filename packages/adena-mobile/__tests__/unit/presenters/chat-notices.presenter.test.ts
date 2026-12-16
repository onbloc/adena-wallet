import { activityNotices, balanceNotices, nftNotices } from '../../../src/presenters/chat-notices.presenter';

const asset = { kind: 'native', assetId: 'ugnot', symbol: 'GNOT', amount: '1', decimals: 6 } as const;

describe('chat notices', () => {
  it('says nothing for a complete lookup', () => {
    expect(balanceNotices({ account: 'g1', assets: [asset] })).toEqual([]);
    expect(balanceNotices(undefined)).toEqual([]);
    expect(nftNotices({})).toEqual([]);
    expect(activityNotices(undefined)).toEqual([]);
  });

  it('says what a balance lookup left out and which balances may be locked, with the end date when known', () => {
    expect(balanceNotices({ account: 'g1', partial: true, assets: [asset, { ...asset, assetId: 'gns', symbol: 'GNS', vesting: {} }] })).toEqual([
      'Some balances are not shown.',
      'Part of the GNS balance may be locked.',
    ]);
    expect(balanceNotices({ account: 'g1', assets: [{ ...asset, vesting: { endTime: '2027-01-01T12:00:00Z' } }] })[0]).toMatch(/^Part of the GNOT balance may be locked until January 1(, 2027)?/);
  });

  it('says when NFTs or older transactions are not shown', () => {
    expect(nftNotices({ partial: true })).toEqual(['Some NFTs are not shown.']);
    expect(activityNotices({ partial: true })).toEqual(['Older transactions are not shown.']);
  });
});
