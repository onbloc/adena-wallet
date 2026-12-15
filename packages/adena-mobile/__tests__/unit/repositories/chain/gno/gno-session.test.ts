import { Secp256k1, Secp256k1Signature, sha256 } from '@cosmjs/crypto';
import { fromBase64, fromHex, toBase64, toBech32 } from '@cosmjs/encoding';
import { Any, MsgCall, MsgCreateSession, MsgRevokeSession } from '@gnolang/gno-js-client';
import { ABCIResponse, PubKeySecp256k1, SessionNotFoundError, Tx } from '@gnolang/tm2-js-client';

import { AppErrorCode } from '../../../../../src/core/errors';
import { TransactionDraft } from '../../../../../src/domain/transaction';
import { GnoChainRepository } from '../../../../../src/repositories/chain/gno/gno-chain.repository';
import { GnoMessage, VmCallValue } from '../../../../../src/repositories/chain/gno/gno-messages';
import { GnoSessionAccount } from '../../../../../src/repositories/chain/gno/gno-session';
import { BUILT_IN_NETWORKS } from '../../../../../src/resources';
import { createFakeGnoProvider } from '../../../../helpers/fake-gno-provider';

const NOW = 1_800_000_000;
const EXPIRY = NOW + 3600;
const REALM = 'gno.land/r/demo/counter';
const ALLOW_PATH = `vm/exec:${REALM}`;
const SPEND_LIMIT = '5000000ugnot';
const FEE = { gasWanted: '50000', gasFee: '50ugnot' };
const NETWORK = { ...BUILT_IN_NETWORKS[0], chainId: 'test-chain' };
// HASH160 of the compressed secp256k1 generator (private scalar 1).
const MASTER_ADDRESS = toBech32('g', fromHex('751e76e8199196d454941c45d1b3a323f1433bd6'));

const keyFromScalar = (scalar: number) => {
  const privateKey = new Uint8Array(32);

  privateKey[31] = scalar;

  return { privateKey, publicKey: Secp256k1.compressPubkey(Secp256k1.makeKeypair(privateKey).pubkey) };
};

const masterKey = keyFromScalar(1);
const sessionKey = keyFromScalar(2);
const setup = (overrides: Parameters<typeof createFakeGnoProvider>[0] = {}) => {
  const fake = createFakeGnoProvider(overrides);
  const repository = new GnoChainRepository(fake.factory);
  const session: GnoSessionAccount = {
    masterAddress: MASTER_ADDRESS,
    sessionAddress: repository.deriveAddress(sessionKey.publicKey, NETWORK),
    publicKey: sessionKey.publicKey,
    accountNumber: '9007199254740993',
    sequence: '17',
    expiresAt: EXPIRY,
    allowPaths: [ALLOW_PATH],
    spendLimit: SPEND_LIMIT,
    spendUsed: '500ugnot',
    spendPeriod: '0',
  };

  return { ...fake, repository, session };
};

const issue = {
  masterAddress: MASTER_ADDRESS,
  publicKey: sessionKey.publicKey,
  fee: FEE,
  expiresAt: EXPIRY,
  allowPaths: [ALLOW_PATH],
  spendLimit: SPEND_LIMIT,
};

const callDraft = (patch: Partial<VmCallValue> = {}): TransactionDraft<GnoMessage> => ({
  networkId: NETWORK.id,
  chainId: NETWORK.chainId,
  fee: FEE,
  memo: '',
  messages: [{
    type: '/vm.m_call',
    value: { caller: MASTER_ADDRESS, pkg_path: REALM, func: 'Increment', args: ['1'], send: '', max_deposit: '30ugnot', ...patch },
  }],
});

const queryData = (value: unknown): ABCIResponse => ({
  response: {
    ResponseBase: {
      Data: toBase64(new TextEncoder().encode(JSON.stringify(value))),
      Error: null,
      Events: null,
      Log: '',
      Info: '',
    },
    Height: '100',
    Key: null,
    Value: null,
    Proof: null,
  },
});

const sessionWire = (session: GnoSessionAccount) => ({
  '@type': '/gno.GnoSessionAccount',
  BaseSessionAccount: {
    BaseAccount: {
      address: session.sessionAddress,
      coins: '',
      public_key: { '@type': '/tm.PubKeySecp256k1', value: toBase64(session.publicKey) },
      account_number: session.accountNumber,
      sequence: session.sequence,
    },
    master_address: session.masterAddress,
    expires_at: String(session.expiresAt),
    spend_limit: session.spendLimit,
    spend_used: session.spendUsed || undefined,
    spend_period: session.spendPeriod === '0' ? undefined : session.spendPeriod,
  },
  allow_paths: session.allowPaths,
});

const verifies = (tx: Tx, signDoc: object, publicKey: Uint8Array): boolean => Secp256k1.verifySignature(
  Secp256k1Signature.fromFixedLength(tx.signatures[0].signature),
  sha256(new TextEncoder().encode(JSON.stringify(signDoc))),
  publicKey,
);

const CAPPED_CALL_AMINO = {
  '@type': '/vm.m_call',
  args: ['1'],
  caller: MASTER_ADDRESS,
  func: 'Increment',
  max_deposit: '30ugnot',
  pkg_path: REALM,
  send: '',
};

const storageEvent = (type: string, amount: string): Any => {
  const bytes = new TextEncoder().encode(amount);

  return Any.create({ type_url: type, value: new Uint8Array([0x12, bytes.length, ...bytes]) });
};

beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(NOW * 1000);
});

afterEach(() => {
  jest.restoreAllMocks();
});

it('master-signs local issue and revoke drafts using the chain auth message wire format', async () => {
  const { repository, session } = setup();
  const create = repository.buildSessionIssueDraft(issue, NETWORK);
  const revoke = repository.buildSessionRevokeDraft({ ...issue, sessionAddress: session.sessionAddress }, NETWORK);
  const createTx = Tx.decode(fromBase64((await repository.signTransaction(create, masterKey, NETWORK)).encoded));
  const revokeTx = Tx.decode(fromBase64((await repository.signTransaction(revoke, masterKey, NETWORK)).encoded));
  const { messages: [createMsg] } = createTx;
  const { messages: [revokeMsg] } = revokeTx;
  const sessionKeyAmino = { '@type': '/tm.PubKeySecp256k1', value: toBase64(session.publicKey) };
  const expectedSignDoc = {
    account_number: '7',
    chain_id: NETWORK.chainId,
    fee: { amount: [{ amount: '50', denom: 'ugnot' }], gas: '50000' },
    memo: '',
    msgs: [] as object[],
    sequence: '3',
  };

  expect(createMsg.type_url).toBe('/auth.m_create_session');
  expect(revokeMsg.type_url).toBe('/auth.m_revoke_session');

  const created = MsgCreateSession.decode(createMsg.value);
  const revoked = MsgRevokeSession.decode(revokeMsg.value);

  expect(created).toMatchObject({ creator: MASTER_ADDRESS, expires_at: BigInt(EXPIRY), spend_period: 0n, allow_paths: [ALLOW_PATH], spend_limit: SPEND_LIMIT });
  expect(revoked.creator).toBe(MASTER_ADDRESS);
  expect(created.session_key?.type_url).toBe('/tm.PubKeySecp256k1');
  expect(PubKeySecp256k1.decode(created.session_key!.value).key).toEqual(session.publicKey);
  expect(revoked.session_key).toEqual(created.session_key);
  expect(createTx.signatures[0].session_addr).toBe('');
  expect(revokeTx.signatures[0].session_addr).toBe('');
  expect(verifies(createTx, {
    ...expectedSignDoc,
    msgs: [{ '@type': '/auth.m_create_session', allow_paths: [ALLOW_PATH], creator: MASTER_ADDRESS, expires_at: String(EXPIRY), session_key: sessionKeyAmino, spend_limit: SPEND_LIMIT }],
  }, masterKey.publicKey)).toBe(true);
  expect(verifies(revokeTx, {
    ...expectedSignDoc,
    msgs: [{ '@type': '/auth.m_revoke_session', creator: MASTER_ADDRESS, session_key: sessionKeyAmino }],
  }, masterKey.publicKey)).toBe(true);
});

it('refuses external auth messages, locally broadened scope, and revocation of a mismatched key', () => {
  const { repository } = setup();
  const create = repository.buildSessionIssueDraft(issue, NETWORK);

  expect(() => repository.parseMessages(create.messages, MASTER_ADDRESS)).toThrow(expect.objectContaining({ code: AppErrorCode.UNSUPPORTED_MESSAGE }));
  expect(() => repository.parseMessages([{ type: '/auth.m_revoke_session', value: {} }], MASTER_ADDRESS))
    .toThrow(expect.objectContaining({ code: AppErrorCode.UNSUPPORTED_MESSAGE }));

  for (const allowPaths of [['*'], ['vm/exec'], ['vm/exec:gno.land/r/demo'], [`${ALLOW_PATH}\n`], ['bank/send']]) {
    expect(() => repository.buildSessionIssueDraft({ ...issue, allowPaths }, NETWORK)).toThrow('Session scope');
  }

  expect(() => repository.buildSessionRevokeDraft({ ...issue, sessionAddress: MASTER_ADDRESS }, NETWORK)).toThrow('does not match');
});

it('reads the latest chain account without losing signer precision or inventing spend resets', async () => {
  const { repository, provider, session } = setup();
  const query = jest.spyOn(provider, 'abciQuery');
  const updated = { ...session, sequence: '18', spendUsed: '850ugnot', spendPeriod: '3600' };

  query.mockResolvedValueOnce(queryData(sessionWire(session))).mockResolvedValueOnce(queryData(sessionWire(updated)));

  await expect(repository.getSessionAccount(MASTER_ADDRESS, session.sessionAddress, NETWORK)).resolves.toEqual(session);
  await expect(repository.getSessionAccount(MASTER_ADDRESS, session.sessionAddress, NETWORK)).resolves.toEqual(updated);
  expect(query).toHaveBeenLastCalledWith({ path: `auth/accounts/${MASTER_ADDRESS}/session/${session.sessionAddress}`, data: new Uint8Array(), height: 0, prove: false });
});

it('distinguishes known absence from RPC failure and fails closed on malformed state or the wrong chain identity', async () => {
  const { repository, provider, session } = setup();
  const query = jest.spyOn(provider, 'abciQuery');
  const lookup = () => repository.getSessionAccount(MASTER_ADDRESS, session.sessionAddress, NETWORK);

  query.mockRejectedValueOnce(new SessionNotFoundError()).mockResolvedValueOnce(queryData(null));
  await expect(lookup()).resolves.toBeNull();
  await expect(lookup()).resolves.toBeNull();

  const wrongKey = { ...session, publicKey: masterKey.publicKey };

  query.mockRejectedValueOnce(new Error('RPC timeout'))
    .mockResolvedValueOnce(queryData({ malformed: true }))
    .mockResolvedValueOnce(queryData(sessionWire(wrongKey)));
  await expect(lookup()).rejects.toMatchObject({ code: AppErrorCode.NETWORK_ERROR, message: 'RPC timeout' });
  await expect(lookup()).rejects.toMatchObject({ code: AppErrorCode.NETWORK_ERROR });
  await expect(lookup()).rejects.toMatchObject({ code: AppErrorCode.NETWORK_ERROR, message: expect.stringContaining('identity') });
});

it('does not treat an absent record on another RPC chain as revocation', async () => {
  const { repository, provider, session } = setup({ chainId: 'different-chain' });

  jest.spyOn(provider, 'abciQuery').mockRejectedValue(new SessionNotFoundError());

  await expect(repository.getSessionAccount(MASTER_ADDRESS, session.sessionAddress, NETWORK))
    .rejects.toMatchObject({ code: AppErrorCode.NETWORK_MISMATCH });
});

it('signs only the approved caller and realm with the session number, sequence, public key and address', async () => {
  const { repository, session } = setup();
  const signed = await repository.signSessionCall(callDraft(), sessionKey, session, NETWORK);
  const tx = Tx.decode(fromBase64(signed.encoded));

  expect(signed).toMatchObject({ accountNumber: session.accountNumber, sequence: session.sequence });
  expect(tx.signatures).toHaveLength(1);
  expect(tx.signatures[0].session_addr).toBe(session.sessionAddress);
  expect(PubKeySecp256k1.decode(tx.signatures[0].pub_key!.value).key).toEqual(session.publicKey);
  expect(tx.messages[0].type_url).toBe('/vm.m_call');
  expect(MsgCall.decode(tx.messages[0].value)).toEqual(callDraft().messages[0].value);
  expect(verifies(tx, {
    account_number: session.accountNumber,
    chain_id: NETWORK.chainId,
    fee: { amount: [{ amount: '50', denom: 'ugnot' }], gas: '50000' },
    memo: '',
    msgs: [CAPPED_CALL_AMINO],
    sequence: session.sequence,
  }, session.publicKey)).toBe(true);
});

it('rejects call substitution or unreviewed spend before signing', async () => {
  const { repository, session } = setup();
  const draft = callDraft();
  const bank: GnoMessage = { type: '/bank.MsgSend', value: { from_address: MASTER_ADDRESS, to_address: session.sessionAddress, amount: '1ugnot' } };
  const refused = [
    { ...draft, messages: [bank] },
    { ...draft, messages: [...draft.messages, bank] },
    callDraft({ caller: session.sessionAddress }),
    callDraft({ pkg_path: `${REALM}/child` }),
    callDraft({ max_deposit: '' }),
    callDraft({ max_deposit: '0ugnot' }),
    callDraft({ send: '1ugnot' }),
  ];

  for (const invalid of refused) {
    await expect(repository.signSessionCall(invalid, sessionKey, session, NETWORK)).rejects.toMatchObject({ code: AppErrorCode.INVALID_REQUEST });
  }

  await expect(repository.signSessionCall(draft, masterKey, session, NETWORK)).rejects.toThrow('does not match');
  await expect(repository.signSessionCall(draft, sessionKey, { ...session, expiresAt: NOW }, NETWORK)).rejects.toThrow('unexpired');
  await expect(repository.signSessionCall(draft, sessionKey, { ...session, spendPeriod: '60' }, NETWORK)).rejects.toThrow('non-resetting');
  await expect(repository.signSessionCall({ ...draft, chainId: 'another-chain' }, sessionKey, session, NETWORK))
    .rejects.toMatchObject({ code: AppErrorCode.NETWORK_MISMATCH });
});

it('simulates with the session address and placeholder signature, counting gross storage and checking the final fee', async () => {
  const { repository, session, state } = setup({
    simulate: tx => ({
      gas_used: 10_000n,
      response_base: tx.fee?.gas_fee === FEE.gasFee
        ? { data: new Uint8Array(), events: [], info: '', log: '', error: { type_url: '/std.SessionLimitError', value: new Uint8Array() } }
        : { data: new Uint8Array(), events: [storageEvent('/tm.StorageDepositEvent', '30ugnot'), storageEvent('/tm.StorageUnlockEvent', '12ugnot')], info: '', log: '' },
    }),
  });

  await expect(repository.estimateSessionCallFee(callDraft({ max_deposit: '' }), session, NETWORK)).resolves.toMatchObject({ storageDeposit: '30' });
  await expect(repository.preflightSessionCall(callDraft(), session, NETWORK))
    .rejects.toMatchObject({ code: AppErrorCode.TRANSACTION_FAILED, message: 'session limit error' });

  const [probe, final] = state.simulated;

  expect(probe.fee?.gas_fee).toBe('1ugnot');
  expect(final.fee).toMatchObject({ gas_fee: FEE.gasFee, gas_wanted: BigInt(FEE.gasWanted) });
  expect(MsgCall.decode(final.messages[0].value).max_deposit).toBe('30ugnot');

  for (const tx of [probe, final]) {
    expect(tx.signatures[0].session_addr).toBe(session.sessionAddress);
    expect(tx.signatures[0].signature).toEqual(new Uint8Array(64));
    expect(PubKeySecp256k1.decode(tx.signatures[0].pub_key!.value).key).toEqual(session.publicKey);
  }
});
