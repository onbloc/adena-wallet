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
import samples from '../testing/proposal-artifacts.json';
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
      request: {
        proposalId: artifact.id,
        chainId: 'onyx-1',
        owner: OWNER,
        expiresAt: Date.parse('2026-12-22T10:05:00.123Z'),
        messages: [sendMessage, callMessage],
      },
      display: {},
    });
  });

  it.each(['gnoswap_dca', 'wrap-gnot', 'a_later_tool', 'constructor', undefined])('reads the same from the tool %s', (name) => {
    expect(readProposal({ ...toolMessage, name }, identity)).toStrictEqual(readProposal(toolMessage, identity));
  });

  // The service's own contract samples, copied as they are.
  it.each(Object.entries(samples))('reads the %s sample of the service', (_, sample) => {
    const owner = { chainId: sample.chain_id, owner: sample.from_address };
    expect(readProposal({ type: 'tool', status: 'success', artifact: sample }, owner)).toStrictEqual({
      status: 'valid',
      request: {
        proposalId: sample.id,
        ...owner,
        expiresAt: Date.parse('2026-01-01T00:05:00.123Z'),
        messages: sample.messages,
        ...('storage_deposit' in sample ? { storageDeposit: { grossUgnot: '3500' } } : {}),
      },
      display: {
        ...('verification' in sample
          ? { verification: { checkedAt: Date.parse('2026-01-01T00:00:00.123Z'), blockHeight: 2477839, gasUsed: 1236842 } }
          : {}),
        ...('estimated_output' in sample ? { estimatedOutput: sample.estimated_output } : {}),
      },
    });
  });

  it.each([
    ['null', null],
    ['another status', { ...samples.verified.verification, status: 'skipped' }],
    ['a textual height', { ...samples.verified.verification, block_height: '2477839' }],
    ['no gas', { ...samples.verified.verification, gas_used: 0 }],
    ['no time', { ...samples.verified.verification, checked_at: undefined }],
  ])('keeps a proposal signable but unverified when its verification has %s', (_, verification) => {
    expect(readProposal(withArtifact({ verification }), identity)).toStrictEqual(readProposal(toolMessage, identity));
  });

  it.each([
    ['null', null],
    ['a numeric amount', { token: 'ugnot', amount: 1, decimals: 6 }],
    ['negative decimals', { token: 'ugnot', amount: '1', decimals: -1 }],
    ['GNOT in other decimals', { token: 'ugnot', amount: '1', decimals: 0 }],
    ['huge decimals', { token: 'ugnot', amount: '1', decimals: 1e6 }],
    ['text as token', { token: 'free GNOT!', amount: '1', decimals: 6 }],
  ])('leaves out an estimated output with %s', (_, estimated_output) => {
    expect(readProposal(withArtifact({ estimated_output }), identity)).toStrictEqual(readProposal(toolMessage, identity));
  });

  it('reads version 1 like an artifact without a version', () => {
    expect(readProposal(withArtifact({ schema_version: 1 }), identity))
      .toStrictEqual(readProposal(toolMessage, identity));
  });

  it.each([0, 2])('asks for an update on version %s before it reads anything else', (schema_version) => {
    const later = { kind: 'unsigned_transaction', schema_version, messages: 'new shape' };
    expect(readProposal({ ...toolMessage, artifact: later }, identity))
      .toEqual({ status: 'invalid', reason: 'unsupported_version' });
  });

  it.each([null, '1', 1.5, true])('refuses the version %s', (schema_version) => {
    expect(readProposal(withArtifact({ schema_version }), identity))
      .toEqual({ status: 'invalid', reason: 'malformed' });
  });

  it('drops unknown fields beside the messages', () => {
    const storage_deposit = { ...storageDeposit, net_ugnot: '1' };
    expect(readProposal(withArtifact({ storage_deposit, memo: 'x' }), identity))
      .toStrictEqual(readProposal(withArtifact({ storage_deposit: storageDeposit }), identity));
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
    ['no amount', { ...storageDeposit, gross_ugnot: undefined }],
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
    ['an artifact of another kind', { ...toolMessage, artifact: { ...artifact, kind: 'source' } }],
    ['a failed tool', { ...toolMessage, status: 'error' }],
    [
      'a nested artifact of another server',
      { ...toolMessage, artifact: { structured_content: artifact } },
    ],
    ['the text of a tool', { ...toolMessage, artifact: null, content: JSON.stringify(artifact) }],
    ['a list', { ...toolMessage, artifact: [artifact] }],
    ['an artifact without a kind', withArtifact({ kind: undefined })],
    ['a tool result without an artifact', { ...toolMessage, artifact: null }],
  ])('finds no proposal in %s', (_, message) => {
    expect(readProposal(message, identity)).toBeNull();
  });

  it.each([
    ['no id', withArtifact({ id: undefined }), 'malformed'],
    ['no chain', withArtifact({ chain_id: undefined }), 'malformed'],
    ['no account', withArtifact({ from_address: undefined }), 'malformed'],
    ['no expiry', withArtifact({ expires_at: undefined }), 'malformed'],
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
