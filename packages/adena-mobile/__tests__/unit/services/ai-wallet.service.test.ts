import { AiWalletService, PROPOSAL_EXPIRED_MESSAGE, PROPOSAL_REFUSED_MESSAGE, ProposalRefusedError } from '../../../src/services/ai-wallet.service';
import approveGns from '../../fixtures/ai/proposal-approve-gns.json';
import transferFoo from '../../fixtures/ai/proposal-transfer-foo-registry.json';
import transferGnot from '../../fixtures/ai/proposal-transfer-gnot.json';
import gnsResource from '../../fixtures/ai/token-resource-grc20-gnoland-1.json';
import { setupWallet } from '../../helpers/render-screen';
import { createTestContainer, RESOURCE_BASE } from '../../helpers/test-container';

// Proposals recorded from the development agent server for another account; they are re-addressed to the test wallet.
const RECORDED_OWNERS = ['g1manfred47kzduec920z88wfr64ylksmdcedlf5', 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5'];
const RECORDED_AT = Date.parse('2026-12-11T09:32:00Z');
const OTHER = 'g16tfjyefrgekf0l8zzccjy2c72nh2mscj3h893q';

// The parts of a recorded proposal these tests change.
interface Proposal {
  chain_id: string;
  from_address: string;
  kind: string;
  amount: string;
  to: string;
  token?: { decimals: number };
  messages: { type: string; value: { from_address: string; to_address: string; amount: string; func: string; args: string[]; package: { files: { body: string }[] } } }[];
}

const setup = async () => {
  const { env, account, network, address } = await setupWallet(createTestContainer());

  env.http
    .on(`${RESOURCE_BASE}/gno-native/gnoland-1.json`, [{ denom: 'ugnot', name: 'Gno.land', symbol: 'GNOT', decimals: 6, image: '/gno-native/images/ugnot.svg' }])
    .on(`${RESOURCE_BASE}/grc20/gnoland-1.json`, gnsResource);
  env.gno.state.balances[address] = '10000000000ugnot';
  env.gno.state.evaluate = (_pkg, expression) => {
    if (expression.includes(`Get("${transferFoo.token.key}")`)) {
      return '("Foo" string)\n("FOO" string)\n(4 int)';
    }

    if (expression.includes(`Get("${approveGns.token.key}")`)) {
      return '("Gnoswap" string)\n("GNS" string)\n(6 int)';
    }

    return '';
  };

  const { container } = env;
  const walletFor = (now = RECORDED_AT): AiWalletService =>
    new AiWalletService(container.accountService, container.chainRegistry, container.transactionService, container.addressBookService, () => now);
  // The recorded owner becomes the test wallet; the recipient or spender stays what the proposal named.
  const forWallet = (proposal: object, owner: string): unknown => JSON.parse(JSON.stringify(proposal).replaceAll(owner, address));

  return { env, wallet: walletFor(), walletFor, account, network, address, forWallet };
};

describe('AiWalletService', () => {
  it('turns a native transfer the server prepared into a draft built by the wallet itself', async () => {
    const { wallet, account, network, address, forWallet } = await setup();
    const draft = await wallet.createDraft(forWallet(transferGnot, RECORDED_OWNERS[0]), account, network);

    expect(draft).toMatchObject({ kind: 'transfer', id: transferGnot.id, toAddress: transferGnot.to, amount: '100000', token: { isNative: true } });
    expect(draft.draft.messages).toEqual([{ type: '/bank.MsgSend', value: { from_address: address, to_address: transferGnot.to, amount: '100000ugnot' } }]);
    expect(draft.expiresAt).toBe(Date.parse(transferGnot.expires_at));
  });

  it('accepts a GRC20 transfer through the registry exactly as the wallet builds it', async () => {
    const { wallet, account, network, forWallet } = await setup();
    const draft = await wallet.createDraft(forWallet(transferFoo, RECORDED_OWNERS[1]), account, network);

    expect(draft).toMatchObject({ kind: 'transfer', amount: '10000', token: { id: 'gno.land/r/moul/demo/grc20/v0.FOO', symbol: 'FOO', decimals: 4, isNative: false } });
    expect(draft.draft.messages).toHaveLength(1);
  });

  it('accepts an approval through the token\'s own function from the curated routes', async () => {
    const { wallet, account, network, forWallet } = await setup();
    const draft = await wallet.createDraft(forWallet(approveGns, RECORDED_OWNERS[0]), account, network);

    expect(draft).toMatchObject({ kind: 'approval', spenderAddress: approveGns.spender, amount: '10000000', token: { symbol: 'GNS' } });
    expect(draft.draft.messages).toEqual([expect.objectContaining({ type: '/vm.m_call', value: expect.objectContaining({ func: 'Approve', pkg_path: 'gno.land/r/gnoswap/gns' }) })]);
  });

  it('names a recipient from the address book', async () => {
    const { env, wallet, account, network, forWallet } = await setup();

    env.container.addressBookService.add({ name: 'Carol', address: transferGnot.to }, network);

    await expect(wallet.createDraft(forWallet(transferGnot, RECORDED_OWNERS[0]), account, network)).resolves.toMatchObject({ recipientName: 'Carol' });
  });

  describe('refuses a proposal that is not what the wallet would build', () => {
    const refused = async (change: (proposal: Proposal, address: string) => void, base: object = transferGnot, owner = RECORDED_OWNERS[0]) => {
      const { wallet, account, network, address, forWallet } = await setup();
      const proposal = forWallet(base, owner) as Proposal;

      change(proposal, address);

      return wallet.createDraft(proposal, account, network);
    };

    it.each<[string, (proposal: Proposal) => void]>([
      ['a different recipient in the messages', p => Object.assign(p.messages[0].value, { to_address: OTHER })],
      ['a different amount in the messages', p => Object.assign(p.messages[0].value, { amount: '100001ugnot' })],
      ['a different sender in the messages', p => Object.assign(p.messages[0].value, { from_address: OTHER })],
      ['an extra message', p => p.messages.push(p.messages[0])],
      ['no message', p => Object.assign(p, { messages: [] })],
      ['another message type', p => Object.assign(p.messages[0], { type: '/vm.m_call' })],
      ['an amount that differs from its messages', p => Object.assign(p, { amount: '200000' })],
      ['another account', p => Object.assign(p, { from_address: OTHER })],
      ['another chain', p => Object.assign(p, { chain_id: 'onyx-1' })],
      ['a zero amount', p => Object.assign(p, { amount: '0' })],
      ['a fractional amount', p => Object.assign(p, { amount: '1.5' })],
      ['an amount above the supported int64 range', p => Object.assign(p, { amount: '9223372036854775808' })],
      ['an expiry beyond the server lifetime and clock allowance', p => Object.assign(p, { expires_at: '2026-12-11T09:39:00Z' })],
      ['an unknown kind', p => Object.assign(p, { kind: 'swap' })],
      ['an invalid recipient', p => Object.assign(p, { to: 'g1notanaddress' })],
      ['a token the wallet reads with other decimals', p => Object.assign(p, { token: { ...p.token, decimals: 18 } })],
      ['a native token with another denomination', p => Object.assign(p.token!, { key: 'ufake' })],
      ['a token with a misleading symbol', p => Object.assign(p.token!, { symbol: 'FAKE' })],
      ['an approval for a native token', p => Object.assign(p, { kind: 'approval', spender: p.to })],
      ['no token', p => Object.assign(p, { token: undefined })],
    ])('%s', async (_name, change) => {
      await expect(refused(change)).rejects.toThrow(new ProposalRefusedError(PROPOSAL_REFUSED_MESSAGE));
    });

    it('does not use metadata from the proposal for an unregistered GRC20', async () => {
      const { env, wallet, account, network, forWallet } = await setup();

      env.gno.state.evaluate = () => '';

      await expect(wallet.createDraft(forWallet(transferFoo, RECORDED_OWNERS[1]), account, network)).rejects.toBeInstanceOf(ProposalRefusedError);
    });

    it('a MsgRun whose source differs by one character', async () => {
      await expect(refused(p => Object.assign(p.messages[0].value.package.files[0], { body: `${p.messages[0].value.package.files[0].body} ` }), transferFoo, RECORDED_OWNERS[1])).rejects.toBeInstanceOf(ProposalRefusedError);
      await expect(refused(p => Object.assign(p.messages[0].value.package.files[0], { body: p.messages[0].value.package.files[0].body.replace('Transfer', 'Approve') }), transferFoo, RECORDED_OWNERS[1])).rejects.toBeInstanceOf(ProposalRefusedError);
    });

    it('an approval that calls another function or another spender', async () => {
      await expect(refused(p => Object.assign(p.messages[0].value, { func: 'Transfer' }), approveGns)).rejects.toBeInstanceOf(ProposalRefusedError);
      await expect(refused(p => Object.assign(p.messages[0].value.args, { 0: OTHER }), approveGns)).rejects.toBeInstanceOf(ProposalRefusedError);
    });

    it('a proposal that has expired, saying so', async () => {
      const { walletFor, account, network, forWallet } = await setup();
      const late = walletFor(Date.parse(transferGnot.expires_at));

      await expect(late.createDraft(forWallet(transferGnot, RECORDED_OWNERS[0]), account, network)).rejects.toThrow(PROPOSAL_EXPIRED_MESSAGE);
    });

    it('anything that is not a proposal', async () => {
      const { wallet, account, network } = await setup();

      for (const junk of [undefined, null, 'x', 5, [], {}, { kind: 'transfer' }]) {
        await expect(wallet.createDraft(junk, account, network)).rejects.toBeInstanceOf(ProposalRefusedError);
      }
    });
  });
});
