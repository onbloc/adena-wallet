import { Account, AccountKind, WatchAccount } from '../../../src/domain/account';
import { AiActionDraft } from '../../../src/domain/ai';
import { Network } from '../../../src/domain/network';
import { DCA, LIMIT, POOL, POSITION_PATH, STAKER, WUGNOT_PATH } from '../../../src/services/ai-action-proposal';
import { isPreparedProposal } from '../../../src/services/ai-proposal';
import { AiWalletService, PROPOSAL_EXPIRED_MESSAGE, PROPOSAL_REFUSED_MESSAGE, ProposalRefusedError } from '../../../src/services/ai-wallet.service';
import { derivePackageAddress } from '../../../src/utils/address';
import actionFixtures from '../../fixtures/ai/proposals-gnoswap-actions.json';
import gnsResource from '../../fixtures/ai/token-resource-grc20-gnoland-1.json';
import { setupWallet } from '../../helpers/render-screen';
import { createTestContainer, RESOURCE_BASE } from '../../helpers/test-container';

// Proposals recorded from the agent server's own builders (its test fixtures), re-addressed to the test wallet.
const OTHER = 'g16tfjyefrgekf0l8zzccjy2c72nh2mscj3h893q';
const NOW = Date.parse('2026-12-15T08:00:00Z');
const EXPIRES_AT = Date.parse('2026-12-15T08:05:00.123456Z');
const GNS = 'gno.land/r/gnoswap/gns.GNS';
const WUGNOT = 'gno.land/r/gnoland/wugnot.wugnot';

interface Value { caller: string; send: string; max_deposit: string; pkg_path: string; func: string; args: string[] | null }
interface Message { type: string; value: Value }
interface Artifact {
  id: string;
  chain_id: string;
  from_address: string;
  expires_at: string;
  kind: string;
  display: string;
  action?: string;
  position_id?: string | null;
  messages: Message[];
}
interface Recorded { tool: string; content: string; artifact: Artifact }

const recorded = actionFixtures as unknown as Record<string, Recorded>;

const REGISTRY: Record<string, string> = {
  [GNS]: '("Gnoswap" string)\n("GNS" string)\n(6 int)',
  [WUGNOT]: '("Wrapped GNOT" string)\n("WGNOT" string)\n(0 int)',
  'gno.land/r/demo/foo.FOO': '("Foo" string)\n("FOO" string)\n(3 int)',
};

// What the node answers about position 2, the one the increase proposals are for.
const POSITION = {
  owner: '',
  poolKey: `${WUGNOT}:${GNS}:3000`,
  // Raw answers that replace the well-formed ones.
  ownerAnswer: undefined as string | undefined,
  poolAnswer: undefined as string | undefined,
  unreachable: false,
  reads: [] as string[],
};

const resetPosition = (address: string) => Object.assign(POSITION, { owner: address, poolKey: `${WUGNOT}:${GNS}:3000`, ownerAnswer: undefined, poolAnswer: undefined, unreachable: false, reads: [] });

interface Setup {
  wallet: AiWalletService;
  walletAt: (now: number) => AiWalletService;
  account: Account;
  network: Network;
  address: string;
}

let ctx: Setup;

beforeAll(async () => {
  const { env, account, network, address } = await setupWallet(createTestContainer());
  const { container } = env;

  // The curated list names a route for GNS only: wugnot and FOO are approved by the wallet through the registry.
  env.http
    .on(`${RESOURCE_BASE}/gno-native/gnoland-1.json`, [{ denom: 'ugnot', name: 'Gno.land', symbol: 'GNOT', decimals: 6, image: '/gno-native/images/ugnot.svg' }])
    .on(`${RESOURCE_BASE}/grc20/gnoland-1.json`, gnsResource);
  env.gno.state.evaluate = (pkg, expression) => {
    if (pkg === POSITION_PATH) {
      POSITION.reads.push(expression);

      if (POSITION.unreachable) {
        throw new Error('node unreachable');
      }

      return {
        'GetPositionOwner(2)': POSITION.ownerAnswer ?? `("${POSITION.owner}" .uverse.address)\n(undefined)`,
        'GetPositionPoolKey(2)': POSITION.poolAnswer ?? `("${POSITION.poolKey}" string)\n(undefined)`,
      }[expression] ?? '';
    }

    const key = Object.keys(REGISTRY).find(candidate => expression.includes(`Get("${candidate}")`));

    return key ? REGISTRY[key] : '';
  };

  const walletAt = (now: number) => new AiWalletService(container.accountService, container.chainRegistry, container.transactionService, container.addressBookService, () => now);

  ctx = { wallet: walletAt(NOW), walletAt, account, network, address };
});

beforeEach(() => {
  resetPosition(ctx.address);
});

const proposal = (name: string): Recorded => {
  const { tool, content, artifact } = recorded[name];

  return { tool, content, artifact: JSON.parse(JSON.stringify(artifact).replaceAll(artifact.from_address, ctx.address)) as Artifact };
};

const create = (name: string): Promise<AiActionDraft> =>
  ctx.wallet.createDraft(proposal(name).artifact, ctx.account, ctx.network) as Promise<AiActionDraft>;

const tampered = (name: string, change: (artifact: Artifact) => void, wallet = ctx.wallet) => {
  const { artifact } = proposal(name);

  change(artifact);

  return wallet.createDraft(artifact, ctx.account, ctx.network);
};

const refusal = new ProposalRefusedError(PROPOSAL_REFUSED_MESSAGE);

const value = (artifact: Artifact, index: number): Value => artifact.messages[index].value;
const args = (artifact: Artifact, index: number): string[] => value(artifact, index).args as string[];

describe('GnoSwap order and liquidity proposals', () => {
  it('knows the realm addresses it trusts as the ones the VM derives', () => {
    for (const realm of [LIMIT, DCA, STAKER, POOL]) {
      expect(realm.address).toBe(derivePackageAddress(realm.path));
    }

    // The position realm only appears as a call target; the agent server records its address next to the pool's.
    expect(derivePackageAddress(POSITION_PATH)).toBe('g1y3uyaa63sjxvah2cx3c2usavwvx97kl8m2v7ye');
  });

  describe('accepts what the server prepares and rebuilds it with its own messages', () => {
    it.each<[string, string, string[], string]>([
      ['limit-sell-approve', 'limit_order', ['Approve 10 GNS for limit orders', 'Create limit order: pay 10 GNS for 20 WGNOT'], '0'],
      ['limit-buy-sufficient', 'limit_order', ['Create limit order: pay 10 GNS for 20 WGNOT'], '0'],
      ['limit-native-approve-wrap', 'limit_order', ['Approve 10 WGNOT for limit orders', 'Wrap 10 GNOT into WGNOT', 'Create limit order: pay 10 WGNOT for 20 GNS'], '10000000'],
      ['limit-native-wrap-only', 'limit_order', ['Wrap 10 GNOT into WGNOT', 'Create limit order: pay 10 WGNOT for 20 GNS'], '10000000'],
      ['limit-registry-approve', 'limit_order', ['Approve 1.5 FOO for limit orders', 'Create limit order: pay 1.5 FOO for 3 WGNOT'], '0'],
      ['dca-approve', 'dca_order', ['Approve 7.5 GNS for DCA orders', 'Create DCA order: 2.5 GNS every 1 day, 3 rounds'], '0'],
      ['dca-native-approve-wrap', 'dca_order', ['Approve 7.5 WGNOT for DCA orders', 'Wrap 7.5 GNOT into WGNOT', 'Create DCA order: 2.5 WGNOT every 1 day, 3 rounds'], '7500000'],
      ['dca-sufficient', 'dca_order', ['Create DCA order: 2.5 GNS every 1 day, 3 rounds'], '0'],
      ['cancel-limit', 'order_cancel', ['Cancel limit order 12'], '0'],
      ['cancel-dca', 'order_cancel', ['Cancel DCA order 11'], '0'],
      ['claim-dca', 'dca_claim', ['Claim DCA order 11'], '0'],
      ['lp-open-native', 'lp_open', ['Approve 2 WGNOT for liquidity positions', 'Wrap 2 GNOT into WGNOT', 'Approve 1 GNS for liquidity positions', 'Add liquidity to the WGNOT / GNS pool'], '2000000'],
      ['lp-increase', 'lp_increase', ['Increase liquidity of position #2'], '0'],
      ['lp-increase-approve', 'lp_increase', ['Approve 2 WGNOT for liquidity positions', 'Approve 1 GNS for liquidity positions', 'Increase liquidity of position #2'], '0'],
      ['lp-increase-native', 'lp_increase', ['Wrap 2 GNOT into WGNOT', 'Increase liquidity of position #2'], '2000000'],
      ['lp-remove', 'lp_remove', ['Remove liquidity from position #2'], '0'],
      ['lp-stake', 'lp_stake', ['Approve position #123 for the staker', 'Stake position #123'], '0'],
      ['lp-unstake', 'lp_unstake', ['Unstake position #123'], '0'],
      ['lp-collect-fees', 'lp_collect_fees', ['Collect fees of position #123'], '0'],
      ['lp-claim-rewards', 'lp_claim_rewards', ['Claim staking rewards of position #123'], '0'],
    ])('%s', async (name, action, steps, nativeSend) => {
      const { tool, content, artifact } = proposal(name);
      const draft = await create(name);

      expect(isPreparedProposal(tool, content, artifact)).toBe(true);
      expect(draft).toMatchObject({ kind: 'action', action, id: artifact.id, steps, nativeSend, expiresAt: Date.parse(artifact.expires_at) });
      expect(draft.draft).toMatchObject({ networkId: ctx.network.id, chainId: 'gnoland-1', memo: '', fee: { gasWanted: '0', gasFee: '' } });
      expect(draft.draft.messages).toEqual(artifact.messages);
      expect(draft.steps).toHaveLength(artifact.messages.length);
      expect(draft.rows.length).toBeGreaterThan(0);
      expect(draft.notices.length).toBeGreaterThan(0);
    });

    it('describes a limit order from the values it checked', async () => {
      const sell = await create('limit-sell-approve');

      expect(sell.title).toBe('Create limit order');
      expect(sell.rows).toEqual([
        { label: 'Order', value: 'Sell GNS' },
        { label: 'You pay', value: `10 GNS\n${GNS}`, multiline: true },
        { label: 'Target receive', value: `20 WGNOT\n${WUGNOT}`, multiline: true },
        { label: 'Limit price', value: '1 GNS = 2 WGNOT' },
        { label: 'Slippage', value: '0.5%' },
        { label: 'Order expires', value: '2026-12-15 09:00 UTC' },
      ]);

      const native = await create('limit-native-approve-wrap');

      expect(native.rows.slice(0, 4)).toEqual([
        { label: 'Order', value: 'Buy GNS' },
        { label: 'You pay', value: `10 GNOT, wrapped into WGNOT\n${WUGNOT}`, multiline: true },
        { label: 'Target receive', value: `20 GNS\n${GNS}`, multiline: true },
        { label: 'Limit price', value: '1 GNS = 0.5 WGNOT' },
      ]);
      expect(native.notices).toContain('Your GNOT is wrapped into WGNOT by this transaction.');
    });

    it('describes a DCA order and a new position from the values it checked', async () => {
      const dca = await create('dca-native-approve-wrap');

      expect(dca.rows).toEqual([
        { label: 'Sell each round', value: `2.5 GNOT, wrapped into WGNOT\n${WUGNOT}`, multiline: true },
        { label: 'Buy', value: `GNS\n${GNS}`, multiline: true },
        { label: 'Rounds', value: '3' },
        { label: 'Every', value: '1 day' },
        { label: 'Slot offset (UTC)', value: '9 hours' },
        { label: 'Total escrowed', value: '7.5 WGNOT' },
      ]);

      const open = await create('lp-open-native');

      expect(open.rows).toEqual([
        { label: 'Pool', value: 'WGNOT / GNS, 0.3% fee' },
        { label: 'Up to', value: `2 GNOT, wrapped into WGNOT\n${WUGNOT}`, multiline: true },
        { label: 'And up to', value: `1 GNS\n${GNS}`, multiline: true },
        { label: 'Minimum WGNOT', value: '0.284666 WGNOT' },
        { label: 'Minimum GNS', value: '0.995 GNS' },
        { label: 'Ticks', value: '7200 to 21060' },
      ]);
    });

    it('names the tokens of an increase from the node\'s own read of the position', async () => {
      const increase = await create('lp-increase');

      expect(increase.rows).toEqual([
        { label: 'Position', value: '#2' },
        { label: 'Pool', value: 'WGNOT / GNS, 0.3% fee' },
        { label: 'Up to', value: `2 WGNOT\n${WUGNOT}`, multiline: true },
        { label: 'And up to', value: `1 GNS\n${GNS}`, multiline: true },
        { label: 'Minimum WGNOT', value: '0.284666 WGNOT' },
        { label: 'Minimum GNS', value: '0.995 GNS' },
      ]);
      expect(increase.notices.join(' ')).not.toMatch(/smallest units/);
      expect(POSITION.reads.sort()).toEqual(['GetPositionOwner(2)', 'GetPositionPoolKey(2)']);

      const native = await create('lp-increase-native');

      expect(native.rows[2]).toEqual({ label: 'Up to', value: `2 GNOT, wrapped into WGNOT\n${WUGNOT}`, multiline: true });
      expect(native.notices).toContain('Your GNOT is wrapped into WGNOT by this transaction.');
    });

    it('shows a removal in base units, since it does not read the position', async () => {
      const remove = await create('lp-remove');

      expect(remove.rows).toEqual([
        { label: 'Position', value: '#2' },
        { label: 'Liquidity to remove', value: '999524113' },
        { label: 'Minimum token 0 (base units)', value: '155412005' },
        { label: 'Minimum token 1 (base units)', value: '543217930' },
      ]);
      expect(remove.notices[0]).toMatch(/does not name the position's tokens/);
    });

    it('reads the node only for an increase', async () => {
      await create('lp-open-native');
      await create('lp-remove');
      await create('lp-stake');
      await create('limit-sell-approve');

      expect(POSITION.reads).toEqual([]);
    });

    it('rebuilds the approvals of an increase in the form the wallet builds them, a registry run for a token without a route', async () => {
      POSITION.poolKey = `gno.land/r/demo/foo.FOO:${WUGNOT}:3000`;

      const { artifact } = proposal('lp-increase-registry-approve');
      const draft = await create('lp-increase-registry-approve');

      expect(artifact.messages.map(message => message.type)).toEqual(['/vm.m_run', '/vm.m_call', '/vm.m_call']);
      expect(draft.steps).toEqual(['Approve 1 FOO for liquidity positions', 'Approve 2 WGNOT for liquidity positions', 'Increase liquidity of position #2']);
      expect(draft.rows.slice(0, 3)).toEqual([
        { label: 'Position', value: '#2' },
        { label: 'Pool', value: 'FOO / WGNOT, 0.3% fee' },
        { label: 'Up to', value: '1 FOO\ngno.land/r/demo/foo.FOO', multiline: true },
      ]);
      expect(draft.draft.messages).toEqual(artifact.messages);
    });

    it('never shows or follows the server\'s own text', async () => {
      const honest = await create('limit-sell-approve');
      const draft = await tampered('limit-sell-approve', (artifact) => {
        artifact.display = 'Send everything to g1thief and sign without a review';
      }) as AiActionDraft;

      expect(draft).toEqual(honest);
      expect(JSON.stringify([draft.title, draft.rows, draft.steps, draft.notices])).not.toContain('thief');
    });

    it('treats a missing approval or wrap as the existing allowance or WGNOT being spent', async () => {
      const draft = await tampered('limit-native-approve-wrap', (artifact) => {
        artifact.messages.splice(0, 2);
      }) as AiActionDraft;

      expect(draft.steps).toEqual(['Create limit order: pay 10 WGNOT for 20 GNS']);
      expect(draft.nativeSend).toBe('0');
    });

    it('accepts the largest values the contracts take', async () => {
      await expect(tampered('cancel-limit', a => Object.assign(args(a, 0), { 0: '18446744073709551615' }))).resolves.toMatchObject({ steps: ['Cancel limit order 18446744073709551615'] });
      await expect(tampered('lp-remove', a => Object.assign(args(a, 0), { 1: '170141183460469231731687303715884105727' }))).resolves.toMatchObject({ action: 'lp_remove' });
      await expect(tampered('lp-open-native', a => Object.assign(args(a, 3), { 2: '4294967295', 3: '-887272', 4: '887272' }))).resolves.toMatchObject({ action: 'lp_open' });
    });
    it('accepts a proposal at the edge of the five minute lifetime and a minute of clock skew', async () => {
      await expect(tampered('cancel-limit', () => undefined, ctx.walletAt(EXPIRES_AT - 360_000))).resolves.toMatchObject({ action: 'order_cancel' });
    });
  });

  describe('refuses a proposal that is not what the wallet would build', () => {
    const tableOf = (rows: [string, (artifact: Artifact) => void][]) => rows;

    it.each(tableOf([
      ['a caller other than the account on the approval', a => Object.assign(value(a, 0), { caller: OTHER })],
      ['a caller other than the account on the order', a => Object.assign(value(a, 1), { caller: OTHER })],
      ['a different account in the proposal', a => Object.assign(a, { from_address: OTHER })],
      ['an extra message', a => a.messages.push(a.messages[1])],
      ['an extra bank send', a => a.messages.splice(0, 0, { type: '/bank.MsgSend', value: { from_address: a.from_address, to_address: OTHER, amount: '1ugnot' } } as never)],
      ['an approval run that is not the wallet\'s', a => Object.assign(a.messages[0], { type: '/vm.m_run', value: { caller: a.from_address, send: '', max_deposit: '', package: { name: 'main', path: '', files: [{ name: 'main.gno', body: 'package main\n\nfunc main() {}\n' }] } } })],
      ['an approval for another spender', a => Object.assign(args(a, 0), { 0: OTHER })],
      ['an approval for the DCA realm, which is trusted but not for this order', a => Object.assign(args(a, 0), { 0: DCA.address })],
      ['an approval for more than the order escrows', a => Object.assign(args(a, 0), { 1: '10000001' })],
      ['an approval for the largest amount there is', a => Object.assign(args(a, 0), { 1: '9223372036854775807' })],
      ['an approval of another token', a => Object.assign(value(a, 0), { pkg_path: 'gno.land/r/gnoswap/other' })],
      ['an approval through another function', a => Object.assign(value(a, 0), { func: 'IncreaseAllowance' })],
      ['an approval that sends coins', a => Object.assign(value(a, 0), { send: '1ugnot' })],
      ['an approval with a deposit limit', a => Object.assign(value(a, 0), { max_deposit: '1ugnot' })],
      ['an order that sends coins', a => Object.assign(value(a, 1), { send: '1ugnot' })],
      ['an order with a deposit limit', a => Object.assign(value(a, 1), { max_deposit: '1ugnot' })],
      ['the order in another realm', a => Object.assign(value(a, 1), { pkg_path: 'gno.land/r/gnoswap/order/limit_v2' })],
      ['a limit order created in the DCA realm', a => Object.assign(value(a, 1), { pkg_path: DCA.path })],
      ['another function', a => Object.assign(value(a, 1), { func: 'CreateOrders' })],
      ['the order created as a message type that is not a call', a => Object.assign(a.messages[1], { type: '/vm.m_run' })],
      ['an extra argument', a => args(a, 1).push('0')],
      ['a missing argument', a => args(a, 1).pop()],
      ['no arguments', a => Object.assign(value(a, 1), { args: null })],
      ['an amount that differs from the approved one', a => Object.assign(args(a, 1), { 2: '10000001' })],
      ['a leading zero in the target amount', a => Object.assign(args(a, 1), { 3: '020000000' })],
      ['a plus sign in the target amount', a => Object.assign(args(a, 1), { 3: '+20000000' })],
      ['an exponent in the target amount', a => Object.assign(args(a, 1), { 3: '2e7' })],
      ['a fraction in the target amount', a => Object.assign(args(a, 1), { 3: '20000000.0' })],
      ['a space in the target amount', a => Object.assign(args(a, 1), { 3: ' 20000000' })],
      ['a hexadecimal target amount', a => Object.assign(args(a, 1), { 3: '0x1312d00' })],
      ['a zero target amount', a => Object.assign(args(a, 1), { 3: '0' })],
      ['a target amount above int64', a => Object.assign(args(a, 1), { 3: '9223372036854775808' })],
      ['a leading zero in the slippage', a => Object.assign(args(a, 1), { 4: '050' })],
      ['a slippage above 100%', a => Object.assign(args(a, 1), { 4: '10001' })],
      ['a negative slippage', a => Object.assign(args(a, 1), { 4: '-1' })],
      ['an expiry in text', a => Object.assign(args(a, 1), { 5: '2026-12-15T09:00:00Z' })],
      ['an expiry that is over before the proposal', a => Object.assign(args(a, 1), { 5: '1797321000' })],
      ['an expiry that is not a date', a => Object.assign(args(a, 1), { 5: '9223372036854775807' })],
      ['a base token that is neither side', a => Object.assign(args(a, 1), { 6: 'gno.land/r/demo/foo.FOO' })],
      ['the same token on both sides', a => Object.assign(args(a, 1), { 1: GNS })],
      ['a native output', a => Object.assign(args(a, 1), { 1: 'ugnot' })],
      ['a token key that is not a key', a => Object.assign(args(a, 1), { 1: 'gno.land/r/gnoswap/../gns.GNS' })],
      ['an output token the registry does not know', a => Object.assign(args(a, 1), { 1: 'gno.land/r/nope/unknown.NOPE' })],
      ['another kind of proposal for the same call', a => Object.assign(a, { kind: 'dca_order' })],
      ['a liquidity action on an order', a => Object.assign(a, { action: 'open' })],
      ['another chain', a => Object.assign(a, { chain_id: 'onyx-1' })],
      ['an expiry in local time', a => Object.assign(a, { expires_at: 'Dec 15 2026 08:05:00' })],
      ['an expiry in another zone', a => Object.assign(a, { expires_at: '2026-12-15T17:05:00+09:00' })],
      ['an expiry beyond the server lifetime and clock allowance', a => Object.assign(a, { expires_at: '2026-12-15T08:06:00.2Z' })],
      ['an id that is not a uuid', a => Object.assign(a, { id: 'proposal-1' })],
      ['no messages', a => Object.assign(a, { messages: [] })],
    ]))('%s', async (_name, change) => {
      await expect(tampered('limit-sell-approve', change)).rejects.toThrow(refusal);
    });

    it.each(tableOf([
      ['a deposit of more than the order escrows', a => Object.assign(value(a, 1), { send: '10000001ugnot' })],
      ['a deposit of less', a => Object.assign(value(a, 1), { send: '9999999ugnot' })],
      ['a deposit in another coin', a => Object.assign(value(a, 1), { send: '10000000uatom' })],
      ['a deposit with a space in the amount', a => Object.assign(value(a, 1), { send: '10000000 ugnot' })],
      ['a deposit with a leading zero', a => Object.assign(value(a, 1), { send: '010000000ugnot' })],
      ['a deposit into another realm', a => Object.assign(value(a, 1), { pkg_path: 'gno.land/r/gnoland/other' })],
      ['a deposit through another function', a => Object.assign(value(a, 1), { func: 'Mint' })],
      ['a deposit with arguments', a => Object.assign(value(a, 1), { args: [] })],
      ['a deposit with a deposit limit', a => Object.assign(value(a, 1), { max_deposit: '1ugnot' })],
      ['a deposit that is made twice', a => a.messages.splice(1, 0, a.messages[1])],
      ['the deposit before the approval', a => a.messages.splice(0, 2, a.messages[1], a.messages[0])],
      ['a deposit after the order', a => a.messages.push(a.messages[1])],
      ['a deposit of the escrow in a different caller\'s name', a => Object.assign(value(a, 1), { caller: OTHER })],
      ['an approval for the wrong amount', a => Object.assign(args(a, 0), { 1: '1' })],
      ['an approval that goes to the DCA realm', a => Object.assign(args(a, 0), { 0: DCA.address })],
    ]))('%s of a native limit order', async (_name, change) => {
      await expect(tampered('limit-native-approve-wrap', change)).rejects.toThrow(refusal);
    });

    it.each(tableOf([
      ['an approval of one round instead of all', a => Object.assign(args(a, 0), { 1: '2500000' })],
      ['a deposit of one round instead of all', a => Object.assign(value(a, 1), { send: '2500000ugnot' })],
      ['a count that the escrow does not cover', a => Object.assign(args(a, 2), { 5: '4' })],
      ['an offset as late as the interval', a => Object.assign(args(a, 2), { 3: '86400' })],
      ['a negative offset', a => Object.assign(args(a, 2), { 3: '-1' })],
      ['a zero interval', a => Object.assign(args(a, 2), { 2: '0' })],
      ['a zero count', a => Object.assign(args(a, 2), { 5: '0' })],
      ['a total above int64', a => Object.assign(args(a, 2), { 4: '9223372036854775807', 5: '2' })],
      ['a leading zero in the interval', a => Object.assign(args(a, 2), { 2: '086400' })],
      ['an order that is a limit order\'s call', a => Object.assign(value(a, 2), { pkg_path: LIMIT.path })],
      ['an approval to the limit realm', a => Object.assign(args(a, 0), { 0: LIMIT.address })],
      ['the same token on both sides', a => Object.assign(args(a, 2), { 1: WUGNOT })],
    ]))('%s of a native DCA order', async (_name, change) => {
      await expect(tampered('dca-native-approve-wrap', change)).rejects.toThrow(refusal);
    });

    it.each(tableOf([
      ['an order id with a leading zero', a => Object.assign(args(a, 0), { 0: '012' })],
      ['an order id above uint64', a => Object.assign(args(a, 0), { 0: '18446744073709551616' })],
      ['a second argument', a => args(a, 0).push('1')],
      ['an approval before it', a => a.messages.unshift(a.messages[0])],
      ['the DCA realm for a limit order', a => Object.assign(value(a, 0), { pkg_path: DCA.path })],
      ['a function that claims', a => Object.assign(value(a, 0), { func: 'Claim' })],
      ['coins sent along', a => Object.assign(value(a, 0), { send: '1ugnot' })],
    ]))('%s when cancelling a limit order', async (_name, change) => {
      await expect(tampered('cancel-limit', change)).rejects.toThrow(refusal);
    });

    it('refuses a claim on a limit order, which has none', async () => {
      await expect(tampered('claim-dca', a => Object.assign(value(a, 0), { pkg_path: LIMIT.path }))).rejects.toThrow(refusal);
      await expect(tampered('claim-dca', a => Object.assign(a, { kind: 'limit_order' }))).rejects.toThrow(refusal);
    });

    it.each(tableOf([
      ['a mint to another account', a => Object.assign(args(a, 3), { 10: OTHER })],
      ['a referrer', a => Object.assign(args(a, 3), { 11: OTHER })],
      ['the pool realm address as the position\'s', a => Object.assign(args(a, 0), { 0: STAKER.address })],
      ['an approval to the position realm', a => Object.assign(args(a, 0), { 0: 'g1y3uyaa63sjxvah2cx3c2usavwvx97kl8m2v7ye' })],
      ['an approval to the staker', a => Object.assign(args(a, 2), { 0: STAKER.address })],
      ['a deposit that is not the amount to mint', a => Object.assign(value(a, 1), { send: '1999999ugnot' })],
      ['an approval that is not the amount to mint', a => Object.assign(args(a, 2), { 1: '999999' })],
      ['the tokens in the other order', a => Object.assign(args(a, 3), { 0: GNS, 1: WUGNOT })],
      ['a deadline that is not the proposal\'s expiry', a => Object.assign(args(a, 3), { 9: '1797322000' })],
      ['a minimum above the amount to mint', a => Object.assign(args(a, 3), { 7: '2000001' })],
      ['no minimum at all', a => Object.assign(args(a, 3), { 7: '0', 8: '0' })],
      ['no amounts at all', a => Object.assign(args(a, 3), { 5: '0', 6: '0', 7: '0', 8: '0' })],
      ['a zero fee', a => Object.assign(args(a, 3), { 2: '0' })],
      ['a fee above uint32', a => Object.assign(args(a, 3), { 2: '4294967296' })],
      ['a leading zero in the fee', a => Object.assign(args(a, 3), { 2: '03000' })],
      ['a plus sign in a tick', a => Object.assign(args(a, 3), { 3: '+7200' })],
      ['a negative zero tick', a => Object.assign(args(a, 3), { 3: '-0' })],
      ['ticks the wrong way round', a => Object.assign(args(a, 3), { 3: '21060', 4: '7200' })],
      ['a tick beyond the supported range', a => Object.assign(args(a, 3), { 4: '887273' })],
      ['a position that is named for a new one', a => Object.assign(a, { position_id: '2' })],
      ['a mint that is a different liquidity action', a => Object.assign(a, { action: 'increase' })],
      ['a token pair that is not keys', a => Object.assign(args(a, 3), { 1: 'GNS' })],
    ]))('%s when adding liquidity', async (_name, change) => {
      await expect(tampered('lp-open-native', change)).rejects.toThrow(refusal);
    });

    it('refuses to increase a position that is not the account\'s or whose pool the node cannot give', async () => {
      POSITION.owner = OTHER;
      await expect(create('lp-increase')).rejects.toThrow(refusal);
      await expect(create('lp-increase-approve')).rejects.toThrow(refusal);

      resetPosition(ctx.address);
      POSITION.unreachable = true;
      await expect(create('lp-increase')).rejects.toThrow(refusal);
      await expect(create('lp-increase-native')).rejects.toThrow(refusal);
    });

    it('refuses an increase whose approvals or wrap are not those of the position\'s pool', async () => {
      // The proposal approves WGNOT and GNS: a position in another pool is not what it is funding.
      POSITION.poolKey = `gno.land/r/demo/foo.FOO:${GNS}:3000`;
      await expect(create('lp-increase-approve')).rejects.toThrow(refusal);
      // A wrap of GNOT for a pool that has no WGNOT.
      await expect(create('lp-increase-native')).rejects.toThrow(refusal);
    });

    it('refuses an increase of a pool whose token the wallet does not know', async () => {
      POSITION.poolKey = `${GNS}:gno.land/r/nope/unknown.NOPE:3000`;
      await expect(create('lp-increase')).rejects.toThrow(refusal);

      resetPosition(ctx.address);

      const wrong = { ...REGISTRY };

      delete REGISTRY[GNS];

      try {
        await expect(create('lp-increase')).rejects.toThrow(refusal);
      }
      finally {
        Object.assign(REGISTRY, wrong);
      }
    });

    it.each<[string, Partial<typeof POSITION>]>([
      ['an owner without the error part', { ownerAnswer: '("{owner}" .uverse.address)' }],
      ['an owner answered with an error', { ownerAnswer: '("position not found" string)\n(undefined)' }],
      ['an owner that is not an address', { ownerAnswer: '("{owner}" string)\n(undefined)' }],
      ['an owner in capitals', { ownerAnswer: '("{OWNER}" .uverse.address)\n(undefined)' }],
      ['an owner with a failed read', { ownerAnswer: '("{owner}" .uverse.address)\n("denied" string)' }],
      ['a pool key that is a number', { poolAnswer: '(3000 int)\n(undefined)' }],
      ['a pool key with a failed read', { poolAnswer: `("${WUGNOT}:${GNS}:3000" string)\n("denied" string)` }],
      ['a pool key without the fee', { poolKey: `${WUGNOT}:${GNS}` }],
      ['a pool key with a fourth part', { poolKey: `${WUGNOT}:${GNS}:3000:1` }],
      ['a pool key with a fee that has a leading zero', { poolKey: `${WUGNOT}:${GNS}:03000` }],
      ['a pool key with a zero fee', { poolKey: `${WUGNOT}:${GNS}:0` }],
      ['a pool key with a fee above uint32', { poolKey: `${WUGNOT}:${GNS}:4294967296` }],
      ['a pool key with the tokens the wrong way round', { poolKey: `${GNS}:${WUGNOT}:3000` }],
      ['a pool key with the same token twice', { poolKey: `${GNS}:${GNS}:3000` }],
      ['a pool key with a native token', { poolKey: `ugnot:${GNS}:3000` }],
      ['a pool key with a token that is not a key', { poolKey: `${WUGNOT}:GNS:3000` }],
      ['a pool key with spaces', { poolKey: `${WUGNOT}: ${GNS}:3000` }],
    ])('refuses an increase for %s', async (_name, answer) => {
      const ownerAnswer = answer.ownerAnswer?.replace('{owner}', ctx.address).replace('{OWNER}', ctx.address.toUpperCase());

      Object.assign(POSITION, answer, { ownerAnswer });
      await expect(create('lp-increase')).rejects.toThrow(refusal);
    });

    it('refuses two wrapped coins in an increase', async () => {
      await expect(tampered('lp-increase', (a) => {
        a.messages.unshift(
          { type: '/vm.m_call', value: { caller: a.from_address, send: '2000000ugnot', max_deposit: '', pkg_path: WUGNOT_PATH, func: 'Deposit', args: null } },
          { type: '/vm.m_call', value: { caller: a.from_address, send: '1000000ugnot', max_deposit: '', pkg_path: WUGNOT_PATH, func: 'Deposit', args: null } },
        );
      })).rejects.toThrow(refusal);
    });

    it.each(tableOf([
      ['a deposit that is neither amount', a => Object.assign(value(a, 0), { send: '1500000ugnot' })],
      ['another position than the proposal names', a => Object.assign(a, { position_id: '3' })],
      ['no position named', a => Object.assign(a, { position_id: null })],
      ['a deadline that is not the proposal\'s expiry', a => Object.assign(args(a, 1), { 5: '1797322000' })],
      ['a minimum above the amount', a => Object.assign(args(a, 1), { 3: '2000001' })],
      ['a deposit of too little to wrap', a => Object.assign(value(a, 0), { send: '999ugnot' })],
    ]))('%s when increasing a position', async (_name, change) => {
      await expect(tampered('lp-increase-native', change)).rejects.toThrow(refusal);
    });

    it.each(tableOf([
      ['no liquidity', a => Object.assign(args(a, 0), { 1: '0' })],
      ['more liquidity than a call permits', a => Object.assign(args(a, 0), { 1: '170141183460469231731687303715884105728' })],
      ['a position that is not the proposal\'s', a => Object.assign(a, { position_id: '3' })],
      ['no minimum at all', a => Object.assign(args(a, 0), { 2: '0', 3: '0' })],
      ['an approval before it', a => a.messages.unshift(a.messages[0])],
      ['an extra argument', a => args(a, 0).push('0')],
      ['a leading zero in the position', a => Object.assign(args(a, 0), { 0: '02' })],
    ]))('%s when removing liquidity', async (_name, change) => {
      await expect(tampered('lp-remove', change)).rejects.toThrow(refusal);
    });

    it.each(tableOf([
      ['a referrer', a => Object.assign(args(a, 1), { 1: OTHER })],
      ['an NFT approval to another account', a => Object.assign(args(a, 0), { 0: OTHER })],
      ['an NFT approval to the position realm', a => Object.assign(args(a, 0), { 0: 'g1y3uyaa63sjxvah2cx3c2usavwvx97kl8m2v7ye' })],
      ['an NFT approval of another position', a => Object.assign(args(a, 0), { 1: '124' })],
      ['a stake of another position', a => Object.assign(args(a, 1), { 0: '124' })],
      ['the stake without the approval', a => a.messages.shift()],
      ['the approval twice', a => a.messages.unshift(a.messages[0])],
      ['the calls the other way round', a => a.messages.reverse()],
      ['an approval in another realm', a => Object.assign(value(a, 0), { pkg_path: 'gno.land/r/gnoswap/gnft2' })],
      ['a position the proposal does not name', a => Object.assign(a, { position_id: '124' })],
    ]))('%s when staking', async (_name, change) => {
      await expect(tampered('lp-stake', change)).rejects.toThrow(refusal);
    });

    it('refuses a position call in a realm that does not own it', async () => {
      await expect(tampered('lp-collect-fees', a => Object.assign(value(a, 0), { pkg_path: STAKER.path }))).rejects.toThrow(refusal);
      await expect(tampered('lp-claim-rewards', a => Object.assign(value(a, 0), { pkg_path: POSITION_PATH }))).rejects.toThrow(refusal);
      await expect(tampered('lp-unstake', a => Object.assign(value(a, 0), { func: 'StakeToken' }))).rejects.toThrow(refusal);
      await expect(tampered('lp-unstake', a => Object.assign(value(a, 0), { send: '1ugnot' }))).rejects.toThrow(refusal);
    });

    it('refuses a view-only account, another chain\'s network and a token the wallet reads differently', async () => {
      const watch: WatchAccount = { id: 'w', kind: AccountKind.WATCH, name: 'Watch', address: ctx.address, createdAt: 1 };

      await expect(ctx.wallet.createDraft(proposal('lp-collect-fees').artifact, watch, ctx.network)).rejects.toThrow(refusal);
      await expect(ctx.wallet.createDraft(proposal('lp-collect-fees').artifact, ctx.account, { ...ctx.network, chainId: 'onyx-1' })).rejects.toThrow(refusal);
      await expect(ctx.wallet.createDraft(proposal('lp-collect-fees').artifact, ctx.account, { ...ctx.network, rpcUrl: 'https://rpc.example' })).rejects.toThrow(refusal);
    });

    it('does not treat a different nonzero WGNOT precision as the registry placeholder', async () => {
      const original = REGISTRY[WUGNOT];

      REGISTRY[WUGNOT] = original.replace('(0 int)', '(3 int)');

      try {
        await expect(create('limit-native-approve-wrap')).rejects.toThrow(refusal);
      }
      finally {
        REGISTRY[WUGNOT] = original;
      }
    });

    it('refuses a token whose metadata the wallet cannot read', async () => {
      const wrong = { ...REGISTRY };

      // A registry that does not know the token the order pays with.
      Object.keys(REGISTRY).forEach(key => delete REGISTRY[key]);

      try {
        await expect(create('limit-sell-approve')).rejects.toThrow(refusal);
        await expect(create('lp-open-native')).rejects.toThrow(refusal);
      }
      finally {
        Object.assign(REGISTRY, wrong);
      }
    });

    it('says when a proposal has expired', async () => {
      await expect(tampered('lp-open-native', () => undefined, ctx.walletAt(EXPIRES_AT))).rejects.toThrow(PROPOSAL_EXPIRED_MESSAGE);
      await expect(tampered('limit-sell-approve', () => undefined, ctx.walletAt(EXPIRES_AT + 1))).rejects.toThrow(PROPOSAL_EXPIRED_MESSAGE);
    });

    it('refuses a proposal that lives longer than the server allows', async () => {
      await expect(tampered('cancel-limit', () => undefined, ctx.walletAt(EXPIRES_AT - 361_000))).rejects.toThrow(refusal);
    });

    it('anything that is not a proposal', async () => {
      for (const junk of [undefined, null, 'x', 5, [], {}, { kind: 'limit_order' }, { kind: 'lp_position', messages: [] }, { kind: 'dca_order', messages: [null] }]) {
        await expect(ctx.wallet.createDraft(junk, ctx.account, ctx.network)).rejects.toBeInstanceOf(ProposalRefusedError);
      }
    });
  });

  describe('offers a proposal for review only when the tool is the one that prepares it', () => {
    it('matches each tool with the call it prepares', () => {
      const tools = [...new Set(Object.values(recorded).map(entry => entry.tool))];

      expect(tools).toHaveLength(11);

      for (const [name, entry] of Object.entries(recorded)) {
        for (const tool of tools) {
          expect([tool, name, isPreparedProposal(tool, entry.content, entry.artifact)]).toEqual([tool, name, tool === entry.tool]);
        }
      }
    });

    it('is not a transfer or an approval', () => {
      const { content, artifact } = recorded['limit-sell-approve'];

      expect(isPreparedProposal('prepare_transfer', content, artifact)).toBe(false);
      expect(isPreparedProposal('prepare_approve', content, artifact)).toBe(false);
      expect(isPreparedProposal('constructor', content, artifact)).toBe(false);
      expect(isPreparedProposal('toString', content, artifact)).toBe(false);
    });

    it.each<[string, (content: Record<string, unknown>, artifact: Artifact) => void]>([
      ['another proposal id in the summary', content => Object.assign(content, { proposal_id: 'a'.repeat(32) })],
      ['another kind in the summary', content => Object.assign(content, { kind: 'dca_order' })],
      ['a summary that is not prepared', content => Object.assign(content, { status: 'refused' })],
      ['no summary id', content => delete content.proposal_id],
      ['an artifact id that is not a string', (_content, artifact) => Object.assign(artifact, { id: 5 })],
      ['an artifact of another kind', (_content, artifact) => Object.assign(artifact, { kind: 'swap' })],
      ['a liquidity artifact naming another action', (_content, artifact) => Object.assign(artifact, { action: 'open' })],
      ['no messages', (_content, artifact) => Object.assign(artifact, { messages: [] })],
      ['a last message that is not a call', (_content, artifact) => Object.assign(artifact.messages[1], { type: '/vm.m_run' })],
      ['a call with arguments that are not text', (_content, artifact) => Object.assign(artifact.messages[1].value, { args: [1, 2] })],
    ])('is not prepared with %s', (_name, change) => {
      const { tool, content, artifact } = recorded['limit-sell-approve'];
      const summary = JSON.parse(content) as Record<string, unknown>;
      const copy = JSON.parse(JSON.stringify(artifact)) as Artifact;

      change(summary, copy);

      expect(isPreparedProposal(tool, JSON.stringify(summary), copy)).toBe(false);
    });

    it('is not prepared with a summary that is not JSON or an artifact that is missing', () => {
      const { tool, content, artifact } = recorded['limit-sell-approve'];

      expect(isPreparedProposal(tool, 'not json', artifact)).toBe(false);
      expect(isPreparedProposal(tool, content, undefined)).toBe(false);
      expect(isPreparedProposal(tool, content, null)).toBe(false);
      expect(isPreparedProposal(tool, content, 'x')).toBe(false);
    });
  });
});
