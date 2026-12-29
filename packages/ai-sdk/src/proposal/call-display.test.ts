import { describe, expect, it } from 'vitest';

import { artifact, callMessage, identity, sendMessage, toolMessage } from '../testing/fixtures';
import { VISIBLE_JOINER_TEXTS } from '../testing/joiners';
import { readProposal } from './read-proposal';

const swap = { ...callMessage, value: { ...callMessage.value, args: ['ugnot', '1000000', '950000'] } };
const gnot = { path: 'ugnot', symbol: 'GNOT', decimals: 6 };
const gns = { path: 'gno.land/r/gnoswap/gns.GNS', symbol: 'GNS', decimals: 6 };
const args = [
  { name: 'inputToken', role: null, token: null },
  { name: 'amountIn', role: 'pay', token: gnot },
  { name: 'amountOutMin', role: 'receive_min', token: gns },
];

const read = (changes: object): { request: unknown; display: unknown } => {
  const reading = readProposal(
    { ...toolMessage, artifact: { ...artifact, messages: [sendMessage, swap], ...changes } },
    identity,
  );
  if (reading?.status !== 'valid') throw new Error('not valid');
  return reading;
};
const displayOf = (changes: object): unknown => read(changes).display;

describe('call display', () => {
  it('reads the names of a call and never adds them to what is signed', () => {
    const calls = [null, { app: 'GnoSwap', args }];
    expect(displayOf({ calls })).toEqual({ calls });
    expect(read({ calls }).request).toEqual(read({}).request);
  });

  it.each([
    ['another number of messages', [{ app: null, args }]],
    ['another number of arguments', [null, { app: null, args: args.slice(1) }]],
    ['names for a send', [{ app: null, args: [] }, null]],
    ['an argument without a name', [null, { app: null, args: [{}, ...args.slice(1)] }]],
    ['a name with a hidden character', [null, { app: null, args: [{ name: 'a\u202eb' }, ...args.slice(1)] }]],
    ['no list', { app: 'GnoSwap' }],
  ])('leaves out calls with %s', (_, calls) => {
    expect(displayOf({ calls })).toEqual({});
  });

  it('drops an unknown role, an invalid token and an invalid app name', () => {
    const calls = [null, {
      app: 'Gno\nSwap',
      args: [
        { name: 'a', role: 'refund', token: { ...gnot, decimals: 8 } },
        { name: 'b', role: 'pay', token: { ...gns, symbol: 'G\u200bNS' } },
        { name: 'c', role: 'pay', token: { ...gns, decimals: 31 } },
      ],
    }];
    expect(displayOf({ calls })).toEqual({
      calls: [null, {
        app: null,
        args: [
          { name: 'a', role: null, token: null },
          { name: 'b', role: 'pay', token: null },
          { name: 'c', role: 'pay', token: null },
        ],
      }],
    });
  });

  it.each(VISIBLE_JOINER_TEXTS)('allows no joiner in an app, argument or symbol: %j', (text) => {
    const [first, ...others] = args;
    expect(displayOf({ calls: [null, { app: 'GnoSwap', args: [{ ...first, name: text }, ...others] }] })).toEqual({});
    const calls = [null, { app: text, args: [{ ...first, token: { ...gnot, symbol: text } }, ...others] }];
    expect(displayOf({ calls })).toEqual({ calls: [null, { app: null, args }] });
    const estimate = { token: gns.path, amount: '1', decimals: 6 };
    expect(displayOf({ estimated_output: { ...estimate, symbol: text } })).toEqual({ estimatedOutput: estimate });
  });

  it('reads the symbol of an estimate and drops one that cannot be shown', () => {
    const estimate = { token: gns.path, amount: '1', decimals: 6 };
    expect(displayOf({ estimated_output: { ...estimate, symbol: 'GNS' } }))
      .toEqual({ estimatedOutput: { ...estimate, symbol: 'GNS' } });
    expect(displayOf({ estimated_output: { ...estimate, symbol: 'G\nNS' } })).toEqual({ estimatedOutput: estimate });
  });
});
