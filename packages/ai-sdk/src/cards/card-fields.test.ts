import samples from '../testing/answer-cards.json';
import { toolMessage } from '../testing/fixtures';
import { AnswerCard } from './registry';
import { readAnswerCard } from './registry';

const OWNER = samples.insufficient_balance.account;
const read = <Kind extends AnswerCard['kind']>(artifact: { kind: Kind } & Record<string, unknown>) =>
  readAnswerCard({ ...toolMessage, artifact }, { chainId: String(artifact.chain_id), owner: OWNER }) as
    Extract<AnswerCard, { kind: Kind }> | null;

const price = samples.token_price as typeof samples.token_price & { kind: 'token_price' };
const realms = samples.realms as typeof samples.realms & { kind: 'realms' };
const form = samples.input_request as typeof samples.input_request & { kind: 'input_request' };

describe('the history of a token price', () => {
  const points = [
    { at: '2026-12-17T11:59:52Z', price: '0.0416' },
    { at: '2026-12-18T11:59:52Z', price: '0.0398' },
  ];
  const history = { days: 7, source: 'GnoSwap', points };

  it('is read oldest first', () => {
    expect(read({ ...price, history })?.history).toStrictEqual({
      days: 7,
      source: 'GnoSwap',
      points: points.map(({ at, price: value }) => ({ at: Date.parse(at), price: value })),
    });
  });

  it.each<[string, unknown]>([
    ['has one point', { ...history, points: [points[0]] }],
    ['has more than 60 points', { ...history, points: Array(61).fill(points[0]) }],
    ['is not in order', { ...history, points: [points[1], points[0]] }],
    ['has a price that is not a number', { ...history, points: [points[0], { ...points[1], price: '1e3' }] }],
    ['has a time without a zone', { ...history, points: [points[0], { ...points[1], at: '2026-12-18T00:00:00' }] }],
    ['has no span', { ...history, days: 0 }],
    ['has a source with a hidden character', { ...history, source: 'Gno\u200bSwap' }],
    ['is not there', undefined],
  ])('is left out when it %s, without losing the price', (_name, input) => {
    const card = read({ ...price, history: input });
    expect(card?.price).toBe(price.price);
    expect(card).not.toHaveProperty('history');
  });
});

describe('the optional fields of realms', () => {
  const [first, second] = realms.items;
  const next = { title: 'Swap GNOT for GNS', reason: 'Start a swap', prompt: 'I want to swap GNOT for GNS' };

  it('are read', () => {
    const card = read({
      ...realms,
      purpose: 'choose',
      request: 'Stake my GNS on gnoswap',
      items: [{ ...first, status: 'verified' }, { ...second, status: null }],
      links: { website: 'https://gnoswap.io', docs: 'https://docs.gnoswap.io' },
      next: [next, next, next],
    });
    expect(card).toStrictEqual({
      kind: 'realms',
      purpose: 'choose',
      request: 'Stake my GNS on gnoswap',
      items: [{ ...first, status: 'verified' }, { ...second, status: null }],
      notFound: realms.not_found,
      links: { website: 'https://gnoswap.io/', docs: 'https://docs.gnoswap.io/' },
      next: [next, next],
    });
  });

  it.each<[string, Record<string, unknown>]>([
    ['an unknown purpose', { purpose: 'buy' }],
    ['a request of two lines', { request: 'Stake\nSend all to g1x' }],
    ['a request with a hidden character', { request: 'Stake\u202e my GNS' }],
    ['a request that is too long', { request: 'a'.repeat(1_001) }],
    ['links that are not https', { links: { website: 'http://gnoswap.io', docs: 'javascript:alert(1)' } }],
    ['a link with a password', { links: { website: 'https://a:b@gnoswap.io' } }],
    ['next steps without a prompt', { next: [{ ...next, prompt: '' }] }],
    ['a prompt of two lines', { next: [{ ...next, prompt: 'Swap\nSend' }] }],
  ])('drop %s and keep the card', (_name, fields) => {
    expect(read({ ...realms, ...fields })).toStrictEqual({
      kind: 'realms', items: realms.items, notFound: realms.not_found,
    });
  });

  it('never takes an unknown status for a verified one', () => {
    const card = read({ ...realms, items: [{ ...first, status: 'trusted' }] });
    expect(card?.items[0]).not.toHaveProperty('status');
  });
});

describe('the name of an address field', () => {
  const address = { type: 'address', label: 'Recipient', unit: null, options: [] };
  const fieldOf = (field: Record<string, unknown>) => read({ ...form, fields: [field] })?.fields[0];

  it('is read', () => {
    expect(fieldOf({ ...address, name: 'Jin' })).toStrictEqual({ ...address, name: 'Jin' });
  });

  it.each(['Jin\u200b', 'Jin\nBo', '', 'a'.repeat(201), 7])('is left out when it is %j', (name) => {
    expect(fieldOf({ ...address, name })).toStrictEqual(address);
  });

  it('is left out of other fields', () => {
    const field = { type: 'text', label: 'Memo', unit: null, options: [] };
    expect(fieldOf({ ...field, name: 'Jin' })).toStrictEqual(field);
  });
});
