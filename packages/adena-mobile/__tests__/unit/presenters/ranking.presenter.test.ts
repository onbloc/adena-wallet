import { AiRanking } from '../../../src/domain/ai';
import { Token, TokenType } from '../../../src/domain/token';
import { formatShortDateTime } from '../../../src/presenters/activity.presenter';
import { RankedTokenPricing, toRankingView } from '../../../src/presenters/ranking.presenter';
import { Trend } from '../../../src/utils/price';

const GNS: Token = { id: 'gno.land/r/gnoswap/gns', networkId: 'gnoland', family: 'gno', type: TokenType.GRC20, name: 'GNS', symbol: 'GNS', decimals: 6, pkgPath: 'gno.land/r/gnoswap/gns', imageUrl: 'https://example.com/gns.svg', isNative: false } as Token;
const pricing = (priced: boolean, loading = false): RankedTokenPricing => ({
  tokenOf: item => ({ ...GNS, id: item.path, symbol: item.symbol, name: item.name }),
  priceOf: token => priced ? { tokenId: token.id, networkId: 'gnoland', usd: 0.0102752, change24h: -3.33 } : undefined,
  priceLoading: loading,
});
const token = { path: 'gno.land/r/gnoswap/gns', symbol: 'GNS', name: 'Gnoswap', decimals: 6, holders: 1628, transactions24h: 1, creationConfirmed: true, createdAt: '2026-09-16T04:34:22Z' };
const collection = { id: 'k', symbol: 'GNFT', name: 'GNOSWAP NFT', holders: 27, totalSupply: '1520', createdAt: '2026-10-21T10:17:56Z' };

describe('toRankingView', () => {
  it('draws a token with the app\'s price and 24h change, ranked from 1', () => {
    const view = toRankingView({ kind: 'tokens', sort: 'active', items: [token], truncated: false }, pricing(true));

    expect(view.title).toBe('Most active tokens');
    expect(view.rows[0]).toMatchObject({ rank: 1, name: 'Gnoswap', caption: 'GNS · 1 tx (24h)', value: '$0.01027', detail: '-3.33%', trend: Trend.NEGATIVE, token: { symbol: 'GNS', imageUrl: 'https://example.com/gns.svg' }, valueLoading: false });
  });

  it('shows no price rather than 0 when the token has none, and keeps the placeholder while prices load', () => {
    const ranking: AiRanking = { kind: 'tokens', sort: 'holders', items: [{ ...token, holders: null }], truncated: false };

    expect(toRankingView(ranking, pricing(false)).rows[0]).toMatchObject({ caption: 'GNS', value: undefined, detail: undefined, valueLoading: false });
    expect(toRankingView(ranking, pricing(false, true)).rows[0].valueLoading).toBe(true);
  });

  it('says a recent token\'s age only as the indexer knows it', () => {
    const view = (creationConfirmed: boolean): string | undefined => toRankingView({ kind: 'tokens', sort: 'recent', items: [{ ...token, creationConfirmed }], truncated: false }, pricing(false)).rows[0].caption;

    const created = formatShortDateTime(token.createdAt);

    expect(view(true)).toBe(`GNS · Created ${created}`);
    expect(view(false)).toBe(`GNS · Indexed ${created}`);
  });

  it('draws an active collection by its events, listing only the kinds of event that happened', () => {
    const view = toRankingView({ kind: 'collections', sort: 'active', truncated: true, items: [{ ...collection, activity: { mints: 12, transfers: 1, burns: 0, events: 13 } }] }, pricing(false));

    expect(view.title).toBe('Most active NFT collections');
    expect(view.truncated).toBe(true);
    expect(view.rows[0]).toMatchObject({ name: 'GNOSWAP NFT', caption: 'GNFT · 27 holders', value: '13 events', detail: '12 mints · 1 transfer' });
    expect(view.rows[0].token).toBeUndefined();
  });

  it('draws top and recent collections, a null count as missing and a large supply with separators', () => {
    const top = toRankingView({ kind: 'collections', sort: 'top', items: [collection, { ...collection, id: 'j', holders: null, totalSupply: null }], truncated: false }, pricing(false));
    const recent = toRankingView({ kind: 'collections', sort: 'recent', items: [{ ...collection, holders: 1 }], truncated: false }, pricing(false));

    expect(top.rows.map(row => [row.caption, row.value])).toEqual([['GNFT · 1,520 NFTs', '27 holders'], ['GNFT', undefined]]);
    expect(recent.rows[0]).toMatchObject({ caption: 'GNFT · 1 holder', value: formatShortDateTime(collection.createdAt) });
  });

  it('draws a mint by its NFT with the recipient shortened', () => {
    const view = toRankingView({ kind: 'mints', truncated: false, items: [{ collectionName: 'GNOSWAP NFT', collectionSymbol: 'GNFT', nftId: '51', to: 'g1y3uyaa63sjxvah2cx3c2usavwvx97kl8m2v7ye', mintedAt: '2026-12-16T02:11:14Z', blockHeight: 9 }] }, pricing(false));

    expect(view.title).toBe('Latest NFT mints');
    expect(view.rows[0]).toMatchObject({ name: 'GNOSWAP NFT #51', caption: 'GNFT · to g1y3uy...m2v7ye', value: formatShortDateTime('2026-12-16T02:11:14Z') });
  });
});
