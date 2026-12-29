import samples from '../testing/answer-cards.json';
import { toolMessage } from '../testing/fixtures';
import { HIDDEN_JOINER_TEXTS, VISIBLE_JOINER_TEXTS } from '../testing/joiners';
import { InputRequestCard, inputRequestMessage, readAmountAnswer } from './input-request';
import { ANSWER_CARD_KINDS, readAnswerCard } from './registry';

const OWNER = samples.insufficient_balance.account;
const read = (artifact: object, chainId = (artifact as { chain_id?: string }).chain_id ?? ''): unknown =>
  readAnswerCard({ ...toolMessage, artifact }, { chainId, owner: OWNER });

const { insufficient_balance: balance, token_price: price, exchanges, realms, input_request: form, schedule } = samples;
const GNS = 'gno.land/r/gnoswap/gns.GNS';
const WUGNOT = 'gno.land/r/gnoland/wugnot.wugnot';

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
    expect(read(samples.alternatives)).toStrictEqual({ kind: 'alternatives', items: samples.alternatives.items });
    expect(read(realms)).toStrictEqual({ kind: 'realms', items: realms.items, notFound: realms.not_found });
    expect(read(form)).toStrictEqual({
      kind: 'input_request', question: form.question, request: form.request, fields: form.fields,
    });
    expect(read(schedule)).toStrictEqual({
      kind: 'schedule',
      id: schedule.id,
      expiresAt: Date.parse(schedule.expires_at),
      intervalSeconds: 300,
      checks: 2016,
      maxRuns: 1,
      trigger: schedule.trigger,
      action: {
        kind: 'swap',
        inputToken: GNS,
        outputToken: WUGNOT,
        amount: 'all',
        route: `${GNS}:${WUGNOT}:3000`,
        shares: '100',
        slippageBps: 50,
      },
    });
  });

  it('reads a schedule of fixed messages, and only for its own account', () => {
    const send = (from: string): object => ({
      ...schedule,
      interval_seconds: 60,
      checks: 60,
      max_runs: 60,
      trigger: { kind: 'interval' },
      action: {
        kind: 'messages',
        messages: [
          { type: '/bank.MsgSend', value: { from_address: from, to_address: OWNER, amount: '1000000ugnot' } },
          {
            type: '/vm.m_call',
            value: { caller: from, pkg_path: 'gno.land/r/demo/x', func: 'Tick', args: ['1'], send: '', max_deposit: '' },
          },
        ],
      },
    });
    const card = send(OWNER);
    expect(read(card)).toMatchObject({ trigger: { kind: 'interval' }, action: (card as { action: object }).action });
    expect(read(send(`g1${'p'.repeat(38)}`))).toBeNull();
  });

  it('reads a route of several pools', () => {
    const middle = 'gno.land/r/other/token.T';
    const route = `${GNS}:${middle}:500*POOL*${middle}:${WUGNOT}:3000,${GNS}:${WUGNOT}:3000`;
    expect(read({ ...schedule, action: { ...schedule.action, route, shares: '40,60' } })).toMatchObject({ action: { route } });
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
    ['a schedule of another account', { ...schedule, account: `g1${'p'.repeat(38)}` }],
    ['an id that could join another key', { ...schedule, id: 'a|b' }],
    ['an expiry without a zone', { ...schedule, expires_at: '2026-12-24T09:00:00' }],
    ['a schedule without an end', { ...schedule, checks: null }],
    ['a textual interval', { ...schedule, interval_seconds: '60' }],
    ['more runs than checks', { ...schedule, checks: 2, max_runs: 3 }],
    ['an unconditional schedule that skips checks', { ...schedule, trigger: { kind: 'interval' } }],
    ['a condition of a later version', { ...schedule, trigger: { kind: 'balance' } }],
    ['an action of a later version', { ...schedule, action: { kind: 'stake' } }],
    ...Object.entries({ asset: 'gno.land/r/x', provider: '', direction: 'above', usd: '0' }).map(
      ([key, value]): [string, object] => [`the price ${key} "${value}"`, { ...schedule, trigger: { ...schedule.trigger, [key]: value } }],
    ),
    ...([
      ['input_token', WUGNOT],
      ['output_token', 'gno.land/r/other/token.T'],
      ['amount', '0'],
      ['route', `${WUGNOT}:${GNS}:3000`],
      ['route', `${GNS}:gno.land/r/other/token.T:3000`],
      ['shares', '99'],
      ['shares', '50,50'],
      ['slippage_bps', 10001],
    ] as const).map(
      ([key, value]): [string, object] => [`the swap ${key} "${value}"`, { ...schedule, action: { ...schedule.action, [key]: value } }],
    ),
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

describe('exchange pairs', () => {
  const [first, second] = exchanges.items;

  it('keeps a pair, and drops only the field when it is not one short line', () => {
    const items = [
      { ...first, pair: 'GNOT / USDT' },
      { ...second, pair: 'x'.repeat(61) },
      { ...first, pair: 'GNOT\nUSDT' },
      { ...first, pair: 7 },
    ];
    expect(read({ ...exchanges, items })).toStrictEqual({
      kind: 'exchanges', sourceChain: 'gnoland-1', items: [{ ...first, pair: 'GNOT / USDT' }, second, first, first],
    });
  });
});

describe('joiners in a card', () => {
  it.each(VISIBLE_JOINER_TEXTS)('keeps the pending request of a realm card: %j', (request) => {
    expect(read({ ...realms, request })).toMatchObject({ request });
  });

  it.each(HIDDEN_JOINER_TEXTS)('leaves out a pending request with a hidden joiner: %j', (request) => {
    expect(read({ ...realms, request })).not.toHaveProperty('request');
  });

  it.each(VISIBLE_JOINER_TEXTS)('keeps a next step, a price source and a recipient name: %j', (text) => {
    const next = [{ title: text, reason: text, prompt: text }];
    expect(read({ ...realms, next })).toMatchObject({ next });
    const at = ['2026-12-22T00:00:00Z', '2026-12-23T00:00:00Z'];
    const history = { days: 1, source: text, points: at.map(time => ({ at: time, price: '1' })) };
    expect(read({ ...price, history })).toMatchObject({ history: { source: text } });
    const fields = [{ type: 'address', label: 'To', unit: null, options: [], name: text }];
    expect(read({ ...form, fields })).toMatchObject({ fields: [{ name: text }] });
  });

  it.each(VISIBLE_JOINER_TEXTS)('leaves out a link or a pair with any joiner: %j', (text) => {
    const [first] = exchanges.items;
    const url = `https://a.example/${text}`;
    expect(read({ ...realms, links: { website: url, docs: url } })).not.toHaveProperty('links');
    expect(read({ ...exchanges, items: [{ ...first, pair: text }] })).not.toHaveProperty('items.0.pair');
  });
});

describe('a known amount', () => {
  const address = { type: 'address', label: 'Recipient', unit: null, options: [] };
  const asked = { ...form, fields: [address] };
  const knownOf = (card: object): unknown => (read(card) as InputRequestCard).knownAmount;

  it('is read on a form that only asks for an address', () => {
    expect(knownOf({ ...asked, known_amount: { value: '50', unit: 'GNOT' } })).toEqual({ value: '50', unit: 'GNOT' });
  });

  it.each<[string, object]>([
    ['zero', { value: '0.0', unit: 'GNOT' }],
    ['a negative value', { value: '-1', unit: 'GNOT' }],
    ['a number', { value: 50, unit: 'GNOT' }],
    ['words', { value: '50 GNOT and more', unit: 'GNOT' }],
    ['no unit', { value: '50' }],
    ['a unit with a space', { value: '50', unit: 'GNOT now' }],
  ])('is dropped without the form for %s', (_, known) => {
    const card = read({ ...asked, known_amount: known }) as InputRequestCard;
    expect(card.fields).toEqual([address]);
    expect(card.knownAmount).toBeUndefined();
  });

  it('is dropped on any other form', () => {
    const amount = { value: '50', unit: 'GNOT' };
    expect(knownOf({ ...asked, fields: [address, { ...address, label: 'Other' }], known_amount: amount })).toBeUndefined();
    expect(knownOf({ ...asked, fields: [{ ...address, type: 'text' }], known_amount: amount })).toBeUndefined();
  });
});

describe('alternatives', () => {
  const card = { kind: 'alternatives', chain_id: 'onyx-1' };

  it('keeps the known ones once, in the order sent', () => {
    const items = ['capabilities', 'bridge', 'exchanges', 'capabilities', 7, 'deposit_address'];
    expect(read({ ...card, items })).toStrictEqual({
      kind: 'alternatives', items: ['capabilities', 'exchanges', 'deposit_address'],
    });
  });

  it.each<[string, unknown]>([['only unknown ones', ['bridge']], ['none', []], ['no list', 'exchanges']])(
    'is no card with %s',
    (_, items) => expect(read({ ...card, items })).toBeNull(),
  );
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
