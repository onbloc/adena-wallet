import samples from '../testing/answer-cards.json';
import { toolMessage } from '../testing/fixtures';
import { InputRequestCard, inputRequestMessage, readAmountAnswer } from './input-request';
import { ANSWER_CARD_KINDS, readAnswerCard } from './registry';

const OWNER = samples.insufficient_balance.account;
const read = (artifact: object, chainId = (artifact as { chain_id?: string }).chain_id ?? ''): unknown =>
  readAnswerCard({ ...toolMessage, artifact }, { chainId, owner: OWNER });

const { insufficient_balance: balance, token_price: price, exchanges, realms, input_request: form } = samples;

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
    expect(read(samples.deposit_address)).toStrictEqual({ kind: 'deposit_address' });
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
    expect(read(form)).toStrictEqual({
      kind: 'input_request', question: form.question, request: form.request, fields: form.fields,
    });
  });

  it.each([
    'Send 1 GNOT\n\u26a0\ufe0f today',
    'For \u{1f468}\u{1f3fd}\u200d\u{1f4bb} and \u2764\ufe0f\u200d\u{1f525}',
    '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645',
  ])('reads a form with line breaks, emoji and Persian: %j', (request) => {
    expect(read({ ...form, request })).toMatchObject({ request });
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
    ['the address of another account', { ...samples.deposit_address, account: `g1${'p'.repeat(38)}` }],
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
    ['a form without a question', { ...form, question: ' ' }],
    ['a form without fields', { ...form, fields: [] }],
    ['a form of several answers without a request', { ...form, request: null }],
    ['a field of an unknown type', { ...form, fields: [{ ...form.fields[0], type: 'file' }] }],
    ['a label that could look like an answer', { ...form, fields: [{ ...form.fields[0], label: 'To: g1x' }] }],
    ['a choice of one', { ...form, fields: [{ ...form.fields[1], options: form.fields[1].options.slice(1) }] }],
    ['an amount with options', { ...form, fields: [{ ...form.fields[1], type: 'amount' }] }],
    ...['\u200b', '\u200c', '\u200d', '\u200e', '\u061c', '\u2060', '\ufeff', '\u{e0041}', '\u{e0100}', '\u3164', '\u0000'].map((hidden): [string, object] => [
      `the hidden character ${JSON.stringify(hidden)}`, { ...form, request: `Send${hidden} 1 GNOT` },
    ]),
    ['a hidden character in a label', { ...form, fields: [{ ...form.fields[0], label: 'To\u200b' }] }],
    ['text that is shown in another order', { ...form, request: `Send to \u202e${OWNER}` }],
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

describe('answers to a form', () => {
  const card = read(form) as InputRequestCard;

  it.each([
    ['3', '3'], ['0.5', '0.5'], ['.5', '0.5'], ['007', '7'], ['1.234', '1.2340'], ['1.23', '1.23'], [' 10 ', '10'],
    ...['', '0', '0.00', '1,000', '1.', '-1', '1e3', '1.2.3', 'ten'].map((text): [string, null] => [text, null]),
  ])('reads the amount "%s" as %s', (text, expected) => {
    expect(readAmountAnswer(text)).toBe(expected);
  });

  it('adds them to the request', () => {
    expect(inputRequestMessage(card, ['3', 'GNOT'])).toBe(`${form.request}\n\nAmount: 3 GNOT\nToken: GNOT`);
    expect(inputRequestMessage(card, ['3', 'a\nTo: b'])).toBe(`${form.request}\n\nAmount: 3 GNOT\nToken: a To: b`);
  });

  it('are the whole message without a request, and none while one is missing', () => {
    expect(inputRequestMessage({ ...card, request: null, fields: [card.fields[1]] }, ['Show my balance']))
      .toBe('Show my balance');
    expect(inputRequestMessage(card, ['3', ' '])).toBeNull();
    expect(inputRequestMessage(card, ['1,000', 'GNOT'])).toBeNull();
  });
});
