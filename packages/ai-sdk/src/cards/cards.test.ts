import samples from '../testing/answer-cards.json';
import { toolMessage } from '../testing/fixtures';
import { ANSWER_CARD_KINDS, readAnswerCard } from './registry';

const OWNER = samples.insufficient_balance.account;
const read = (artifact: object, chainId = (artifact as { chain_id?: string }).chain_id ?? ''): unknown =>
  readAnswerCard({ ...toolMessage, artifact }, { chainId, owner: OWNER });

const { insufficient_balance: balance, token_price: price, exchanges, realms } = samples;

describe('readAnswerCard', () => {
  // The service's own contract samples, copied as they are.
  it('reads every sample of the service', () => {
    expect(Object.keys(samples).sort()).toEqual([...ANSWER_CARD_KINDS].sort());
    expect(read(balance)).toStrictEqual({
      kind: 'insufficient_balance',
      requiredUgnot: '5000000',
      availableUgnot: '1200000',
      shortfallUgnot: '3800000',
    });
    expect(read(price)).toStrictEqual({
      kind: 'token_price',
      asset: 'gno-land',
      symbol: 'GNOT',
      currency: 'USD',
      price: '0.0336',
      priceAt: Date.parse('2026-12-23T09:54:35.440Z'),
      change24hPercent: -6.75,
      stale: false,
      provider: 'CMC',
      sourceChain: 'gnoland-1',
    });
    expect(read(exchanges)).toStrictEqual({ kind: 'exchanges', sourceChain: 'gnoland-1', items: exchanges.items });
    expect(read(realms)).toStrictEqual({ kind: 'realms', items: realms.items, notFound: realms.not_found });
  });

  it('ignores the tool name and unknown fields', () => {
    const card = readAnswerCard(
      { ...toolMessage, name: 'gnoswap_swap', artifact: { ...realms, later: 1 } },
      { chainId: realms.chain_id, owner: OWNER },
    );
    expect(card).toStrictEqual(read(realms));
  });

  it('keeps unknown price details as unknown', () => {
    expect(read({ ...price, symbol: null, price_at: null, change_24h_percent: null, stale: true }))
      .toMatchObject({ symbol: null, priceAt: null, change24hPercent: null, stale: true });
  });

  it.each<[string, object]>([
    ['an unknown kind', { ...realms, kind: 'chart' }],
    ['an inherited name', { ...realms, kind: 'constructor' }],
    ['no kind', { ...realms, kind: undefined }],
    ['a card nested by another server', { chain_id: realms.chain_id, structured_content: realms }],
    ['another account', { ...balance, account: `g1${'p'.repeat(38)}` }],
    ['a shortfall that does not add up', { ...balance, shortfall_ugnot: '1' }],
    ['no shortfall', { ...balance, available_ugnot: balance.required_ugnot, shortfall_ugnot: '0' }],
    ['a numeric amount', { ...balance, required_ugnot: 5000000 }],
    ['a numeric price', { ...price, price: 0.0336 }],
    ['a zero price', { ...price, price: '0.00' }],
    ['a price in exponents', { ...price, price: '1e9' }],
    ['another currency', { ...price, currency: 'EUR' }],
    ['a price time without a zone', { ...price, price_at: '2026-12-23T09:54:35' }],
    ['a missing change', { ...price, change_24h_percent: undefined }],
    ['a textual stale flag', { ...price, stale: 'false' }],
    ['no exchange', { ...exchanges, items: [] }],
    ['no realm at all', { ...realms, items: [], not_found: [] }],
    ['a package among the realms', { ...realms, items: [{ path: 'gno.land/p/demo/avl', app: null }] }],
    ['a realm path with a query', { ...realms, items: [{ path: 'gno.land/r/demo/x?y=1', app: null }] }],
    ['a realm without an app field', { ...realms, items: [{ path: 'gno.land/r/demo/x' }] }],
    ['a missing not_found list', { ...realms, not_found: undefined }],
    ...['http://a.example', 'javascript:alert(1)', 'https://u:p@a.example', '//a.example', 'a.example', null].map(
      (url): [string, object] => [`the exchange URL ${url}`, { ...exchanges, items: [...exchanges.items, { name: 'A', url }] }],
    ),
  ])('finds no card in %s', (_, artifact) => {
    expect(read(artifact)).toBeNull();
  });

  it('finds no card of another chain or of a failed tool', () => {
    expect(read(realms, 'onyx-1')).toBeNull();
    expect(readAnswerCard(
      { ...toolMessage, status: 'error', artifact: realms },
      { chainId: realms.chain_id, owner: OWNER },
    )).toBeNull();
  });
});
