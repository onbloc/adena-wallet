import type { TransactionMessage } from '@adena-wallet/ai-sdk';

import { ROUTER_ADDRESS, ROUTER_PATH, WRAPPED_GNOT } from './schedule-swap';
import {
  CallDisplay,
  compareApproval,
  describedCall,
  grantsSpending,
  knownApp,
  SignedCall,
} from './signed-calls';

const OWNER = `g1${'q'.repeat(38)}`;
const TO = `g1${'p'.repeat(38)}`;
const FOO = 'gno.land/r/demo/foo';
const STAKER = 'gno.land/r/gnoswap/staker';
const NFT = 'gno.land/r/gnoswap/gnft';

const call = (path: string, func: string, args: string[]): { type: '/vm.m_call'; value: SignedCall } => ({
  type: '/vm.m_call',
  value: { caller: OWNER, pkg_path: path, func, args, send: '', max_deposit: '' },
});
const token = (path: string): { path: string; symbol: string; decimals: number } =>
  ({ path, symbol: 'X', decimals: 6 });
const forged: CallDisplay = {
  app: 'GnoSwap',
  args: [
    { name: 'You receive', role: 'receive_min', token: null },
    { name: 'refund', role: 'pay', token: token(`${FOO}.FOO`) },
  ],
};
const described = (message: TransactionMessage, display?: CallDisplay): ReturnType<typeof describedCall> =>
  describedCall({ messages: [message] }, display ? [display] : undefined, 0);
const namesOf = (result: ReturnType<typeof describedCall>): unknown => result?.args.map(({ name }) => name);

describe('knownApp', () => {
  it.each([
    ['gno.land/r/gnoswap/router', 'GnoSwap'],
    [STAKER, 'GnoSwap'],
    ['gno.land/r/gnoland/wugnot', 'Gno.land'],
    ['gno.land/r/gnoswapx/staker', null],
    ['gno.land/r/gnoland/wugnot2', null],
    [FOO, null],
  ])('knows %s as %s', (path, app) => {
    expect(knownApp(path)).toBe(app);
  });
});

describe('describedCall', () => {
  it('takes no word of the service about a realm the wallet does not know', () => {
    expect(described(call(FOO, 'Stake', ['1', '2']), forged)).toBeNull();
  });

  it.each([
    ['Transfer', ['To', 'Amount']],
    ['Approve', ['Spender', 'Amount']],
  ])('names the arguments of %s itself, on any realm', (func, names) => {
    const message = call(FOO, func, [TO, '1000']);
    for (const display of [undefined, forged]) {
      expect(namesOf(described(message, display))).toEqual(names);
      expect(described(message, display)?.args.map(({ role }) => role)).toEqual([null, null]);
    }
  });

  it('keeps a token of an amount only when it is the own token of the called realm', () => {
    const transfer = (path: string, key: string): unknown => described(
      call(path, 'Transfer', [TO, '1000']),
      { app: null, args: [forged.args[0], { name: 'amount', role: null, token: token(key) }] },
    )?.args[1].token?.path;
    expect(transfer(FOO, `${FOO}.FOO`)).toBe(`${FOO}.FOO`);
    expect(transfer(FOO, 'gno.land/r/demo/bar.BAR')).toBeUndefined();
    expect(transfer(FOO, 'ugnot')).toBeUndefined();
    expect(transfer('gno.land/r/gnoland/wugnot', 'ugnot')).toBe(WRAPPED_GNOT);
  });

  it('leaves a Transfer of another shape to the rule of its realm', () => {
    expect(described(call(FOO, 'Transfer', ['FOO', TO, '1']), forged)).toBeNull();
    expect(described(call(FOO, 'Transfer', [TO, 'all']), forged)).toBeNull();
  });

  it('keeps names of a known realm, but none that reads like a row of the wallet', () => {
    expect(namesOf(described(call(STAKER, 'CollectReward', ['1', '2']), forged))).toEqual(['Arg 1', 'refund']);
  });

  it.each([
    ['Approve', [ROUTER_ADDRESS, '7']],
    ['TransferFrom', [OWNER, TO, '7']],
  ])('reads no token amount in the %s of the NFT collection, whatever the service says', (func, args) => {
    const item = token(`${NFT}.GNFT`);
    const display = { app: null, args: args.map((_, index) => ({ name: `arg${index}`, role: null, token: item })) };
    const result = described(call(NFT, func, args), display);
    expect(result?.args.map(arg => arg.token)).toEqual(args.map(() => null));
    expect(result?.complete).toBe(false);
  });

  it('takes only the router to say what a call receives', () => {
    expect(described(call(STAKER, 'CollectReward', ['1', '2']), forged)?.args.map(({ role }) => role))
      .toEqual([null, 'pay']);
  });
});

describe('compareApproval', () => {
  it.each(['Transfer', 'Approve', 'Withdraw'])('cannot tell what a %s takes of an approval', (func) => {
    const message = call(FOO, func, [TO, '1000']);
    expect(compareApproval({ realm: FOO, amount: '1000' }, message.value)).toBe('unknown');
  });
});

describe('compareApproval with a swap of the router', () => {
  const GNS = 'gno.land/r/gnoswap/gns.GNS';
  const WUGNOT = 'gno.land/r/gnoland/wugnot';
  const swapOf = (func: string, args: string[]): SignedCall => call(ROUTER_PATH, func, [WRAPPED_GNOT, GNS, ...args]).value;
  const compare = (amount: string, main: SignedCall): string => compareApproval({ realm: WUGNOT, amount }, main);
  const limit = '79228162514264337593543950336';

  it.each([
    ['ExactInSwapRoute', ['100', 'route', '100', '47', '1', '']],
    ['ExactInSingleSwapRoute', ['100', 'route', '47', '0', '1', '']],
  ])('knows that %s takes all it is told to pay', (func, args) => {
    expect(compare('100', swapOf(func, args))).toBe('covered');
    expect(compare('101', swapOf(func, args))).toBe('more');
  });

  it.each([
    ['ExactOutSwapRoute', ['47', 'route', '100', '100', '1', '']],
    ['ExactOutSingleSwapRoute', ['47', 'route', '100', '0', '1', '']],
    ['ExactInSingleSwapRoute', ['100', 'route', '47', limit, '1', '']],
  ])('cannot tell what is left of an approval when %s only limits what it takes', (func, args) => {
    expect(compare('100', swapOf(func, args))).toBe('unknown');
    expect(compare('101', swapOf(func, args))).toBe('more');
  });
});

describe('grantsSpending', () => {
  const owned = (path: string): { symbol: string; decimals: number } | null =>
    (path === `${FOO}.FOO` ? { symbol: 'FOO', decimals: 6 } : null);
  const display: CallDisplay = {
    app: null,
    args: [forged.args[0], { name: 'amount', role: null, token: token(`${FOO}.FOO`) }],
  };
  const grants = (message: TransactionMessage, lookup = owned): boolean =>
    grantsSpending(message, described(message, display), lookup);

  it.each([
    ['an approval', call(FOO, 'Approve', [ROUTER_ADDRESS, '5']), true],
    ['an approval of nothing of a token', call(FOO, 'Approve', [ROUTER_ADDRESS, '0']), false],
    ['an approval of another shape', call(FOO, 'Approve', ['FOO', ROUTER_ADDRESS, '5']), true],
    ['another call', call(FOO, 'Transfer', [ROUTER_ADDRESS, '5']), false],
  ])('says whether %s lets another address spend', (_, message, expected) => {
    expect(grants(message)).toBe(expected);
  });

  it('takes zero for an item unless the wallet knows the token', () => {
    expect(grants(call(FOO, 'Approve', [ROUTER_ADDRESS, '0']), () => null)).toBe(true);
  });
});
