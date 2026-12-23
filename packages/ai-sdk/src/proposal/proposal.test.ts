import {
  artifact,
  callMessage,
  identity,
  OTHER,
  OWNER,
  sendMessage,
  storageDeposit,
  toolMessage,
} from '../testing/fixtures';
import { readProposal } from './read-proposal';
import { parseTransactionRequest } from './transaction';

const withArtifact = (changes: Record<string, unknown>): unknown => ({
  ...toolMessage,
  artifact: { ...artifact, ...changes },
});
const withSend = (changes: Record<string, unknown>): unknown =>
  withArtifact({ messages: [{ ...sendMessage, value: { ...sendMessage.value, ...changes } }] });
const withCall = (changes: Record<string, unknown>): unknown =>
  withArtifact({ messages: [{ ...callMessage, value: { ...callMessage.value, ...changes } }] });

describe('readProposal', () => {
  it('reads an ordered send and call', () => {
    expect(readProposal(toolMessage, identity)).toStrictEqual({
      status: 'valid',
      kind: 'transaction',
      request: {
        proposalId: artifact.id,
        chainId: 'onyx-1',
        owner: OWNER,
        expiresAt: Date.parse('2026-12-22T10:05:00.123Z'),
        messages: [sendMessage, callMessage],
      },
    });
  });

  it.each([
    ['gnoswap_swap', 'swap'],
    ['gnoswap_limit', 'limit'],
    ['gnoswap_dca', 'dca'],
    ['wrap-gnot', 'wrap'],
  ])('reads the same request from %s', (name, kind) => {
    const expected = readProposal(toolMessage, identity);
    expect(readProposal({ ...toolMessage, name }, identity)).toStrictEqual({ ...expected, kind });
  });

  it.each(['deploy_package', 'constructor', undefined])('refuses a transaction from the tool %s', (name) => {
    expect(readProposal({ ...toolMessage, name }, identity))
      .toEqual({ status: 'invalid', reason: 'unsupported_tool' });
  });

  it('carries the storage estimate beside the messages, also when parsed again', () => {
    const reading = readProposal(withArtifact({ storage_deposit: storageDeposit }), identity);
    const request = reading?.status === 'valid' ? reading.request : null;
    expect(request).toMatchObject({
      storageDeposit: { grossUgnot: '1250000' },
      messages: [sendMessage, callMessage],
    });
    expect(parseTransactionRequest(request)).toStrictEqual(request);
  });

  it.each([
    ['null', null],
    ['another status', { ...storageDeposit, status: 'final' }],
    ['no recheck', { ...storageDeposit, requires_wallet_recheck: false }],
    ['a number', { ...storageDeposit, gross_ugnot: 1250000 }],
    ['a negative amount', { ...storageDeposit, gross_ugnot: '-1' }],
    ['a decimal amount', { ...storageDeposit, gross_ugnot: '1.5' }],
    ['a padded amount', { ...storageDeposit, gross_ugnot: '01' }],
    ['an unknown field', { ...storageDeposit, net_ugnot: '1' }],
    ['a missing field', { status: 'simulated', gross_ugnot: '1' }],
  ])('refuses a storage estimate with %s', (_, storage_deposit) => {
    expect(readProposal(withArtifact({ storage_deposit }), identity))
      .toEqual({ status: 'invalid', reason: 'malformed' });
  });

  it('refuses an undefined storage estimate in a request', () => {
    const reading = readProposal(toolMessage, identity);
    const request = reading?.status === 'valid' ? reading.request : null;
    expect(() => parseTransactionRequest({ ...request, storageDeposit: undefined })).toThrow();
  });

  it('does not need the display summary', () => {
    const { card_summary: _summary, ...rest } = artifact;
    expect(readProposal({ ...toolMessage, artifact: rest }, identity)?.status).toBe('valid');
  });

  it('accepts a call without arguments', () => {
    expect(readProposal(withCall({ args: null }), identity)?.status).toBe('valid');
  });

  it.each([
    ['an AI message', { type: 'ai', content: 'CONFIRM', artifact }],
    ['another tool', { ...toolMessage, name: 'gno_read', artifact: { ...artifact, kind: 'source' } }],
    ['a failed tool', { ...toolMessage, status: 'error' }],
    ['a tool result without an artifact', { ...toolMessage, artifact: null }],
  ])('finds no proposal in %s', (_, message) => {
    expect(readProposal(message, identity)).toBeNull();
  });

  it.each([
    ['another kind', withArtifact({ kind: 'signed_transaction' }), 'malformed'],
    ['an unknown artifact field', withArtifact({ memo: 'x' }), 'malformed'],
    ['a date without a zone', withArtifact({ expires_at: '2026-12-22T10:05:00' }), 'malformed'],
    ['no messages', withArtifact({ messages: [] }), 'malformed'],
    ['another chain', withArtifact({ chain_id: 'gnoland-1' }), 'chain_mismatch'],
    [
      'another account',
      withArtifact({
        from_address: OTHER,
        messages: [{ ...sendMessage, value: { ...sendMessage.value, from_address: OTHER } }],
      }),
      'account_mismatch',
    ],
    ['a message from another account', withSend({ from_address: OTHER }), 'account_mismatch'],
    ['a call from another account', withCall({ caller: OTHER }), 'account_mismatch'],
    ['a run message', withArtifact({ messages: [{ type: '/vm.m_run', value: {} }] }), 'unsupported_message'],
    [
      'a session message',
      withArtifact({ messages: [sendMessage, { type: '/auth.m_create_session', value: {} }] }),
      'unsupported_message',
    ],
    ['an unknown message field', withSend({ memo: 'x' }), 'malformed'],
    ['a bad recipient', withSend({ to_address: 'g1short' }), 'malformed'],
    ['a zero amount', withSend({ amount: '0ugnot' }), 'malformed'],
    ['an amount over int64', withSend({ amount: '9223372036854775808ugnot' }), 'malformed'],
    ['a repeated denom', withSend({ amount: '1ugnot,2ugnot' }), 'malformed'],
    ['a pure package', withCall({ pkg_path: 'gno.land/p/demo/avl' }), 'malformed'],
    ['a path outside the realm root', withCall({ pkg_path: 'gno.land/r/../p/x' }), 'malformed'],
    ['an unexported function', withCall({ func: 'increment' }), 'malformed'],
    ['a non-string argument', withCall({ args: [1] }), 'malformed'],
    ['a bad deposit', withCall({ max_deposit: 'all' }), 'malformed'],
  ])('refuses %s', (_, message, reason) => {
    expect(readProposal(message, identity)).toEqual({ status: 'invalid', reason });
  });
});
