import { Secp256k1, Secp256k1Signature, sha256 } from '@cosmjs/crypto';
import { fromBase64, toBase64, toHex } from '@cosmjs/encoding';
import { Any } from '@gnolang/gno-js-client';
import { InsufficientFeeError, PubKeySecp256k1, Tx } from '@gnolang/tm2-js-client';

import { AppError, TransactionPendingError } from '../../../../../src/core/errors';
import { deriveKeyPair, KeyPair } from '../../../../../src/crypto/key-pair';
import { mnemonicToSeed } from '../../../../../src/crypto/mnemonic';
import { computeFee, DEFAULT_FEE_SELECTION, FeeTier, GNO_FEE_POLICY } from '../../../../../src/domain/fee';
import { SimulationSigner } from '../../../../../src/repositories/chain/chain-repository';
import { BUILT_IN_SIGNED_SIMULATION_ENDPOINTS, DEFAULT_GNO_FEE_POLICY, GnoChainRepository } from '../../../../../src/repositories/chain/gno/gno-chain.repository';
import { GnoMessage } from '../../../../../src/repositories/chain/gno/gno-messages';
import { DEFAULT_GNO_BROADCAST_TIMEOUT_MS, DEFAULT_GNO_RPC_TIMEOUT_MS } from '../../../../../src/repositories/chain/gno/gno-provider';
import { feeSizeHeadroomBytes } from '../../../../../src/repositories/chain/gno/gno-tx-encoder';
import { BUILT_IN_NETWORKS } from '../../../../../src/resources';
import { createFakeGnoProvider, txNotFoundError } from '../../../../helpers/fake-gno-provider';
import { TEST_MNEMONIC } from '../../../../helpers/test-container';

const network = { ...BUILT_IN_NETWORKS[0], chainId: 'test-chain' };
const RECIPIENT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

// The fake node reports Block.MaxGas 3B, which becomes the probe gas_wanted.
const PROBE_GAS_WANTED = 3_000_000_000n;
// Gas added for the final fee encoding longer than the probe fee (10 gas per byte).
const FEE_HEADROOM_GAS = feeSizeHeadroomBytes({ gasWanted: PROBE_GAS_WANTED.toString(), gasFee: '1ugnot' }, 'ugnot') * 10;

type MutableProvider = Record<string, (...args: never[]) => unknown>;

let keyPair: KeyPair;
let caller: string;

beforeAll(async () => {
  keyPair = await deriveKeyPair(await mnemonicToSeed(TEST_MNEMONIC), 0);
  caller = new GnoChainRepository(createFakeGnoProvider().factory).deriveAddress(keyPair.publicKey, network);
});

const setup = (overrides: Parameters<typeof createFakeGnoProvider>[0] = {}) => {
  const fake = createFakeGnoProvider({ chainId: network.chainId, ...overrides });

  // The test chain id is not shipped, so its endpoint is trusted explicitly.
  const repository = new GnoChainRepository(fake.factory, DEFAULT_GNO_FEE_POLICY, undefined, {
    signedSimulationEndpoints: [{ chainId: network.chainId, rpcUrl: network.rpcUrl }],
    signedProbeProviderFactory: fake.factory,
  });

  return { ...fake, mutable: fake.provider as unknown as MutableProvider, repository };
};

const failingFactory = async () => {
  throw new Error('dial failed');
};

const errorOf = async (promise: Promise<unknown>): Promise<AppError> => promise.then(
  () => {
    throw new Error('expected rejection');
  },
  (error: AppError) => error,
);

const send = (): GnoMessage => ({ type: '/bank.MsgSend', value: { from_address: caller, to_address: RECIPIENT, amount: '1000ugnot' } });
const run = (body = 'package main\nfunc main() {}'): GnoMessage => ({
  type: '/vm.m_run',
  value: { caller, send: '', max_deposit: '', package: { name: 'main', path: '', files: [{ name: 'main.gno', body }] } },
});
const addpkg = (): GnoMessage => ({
  type: '/vm.m_addpkg',
  value: { creator: caller, send: '', max_deposit: '', package: { name: 'x', path: 'gno.land/r/demo/x', files: [{ name: 'x.gno', body: 'package x' }] } },
});
const draftOf = (messages: GnoMessage[], memo = '') => ({ networkId: network.id, chainId: network.chainId, messages, memo, fee: { gasWanted: '200000', gasFee: '200ugnot' } });

const storageEvent = (typeUrl: string, fee: string): Any => {
  const bytes = new TextEncoder().encode(fee);

  return Any.create({ type_url: typeUrl, value: new Uint8Array([0x12, bytes.length, ...bytes]) });
};

describe('GnoChainRepository', () => {
  it('exposes the family and default fee policy', () => {
    expect(setup().repository.family).toBe('gno');
    expect(DEFAULT_GNO_FEE_POLICY).toEqual({
      defaultGasPrice: { amount: 1, gas: 1000 },
      simulationGasWanted: '100000000',
      unboundedSimulationGasWanted: '3000000000',
      txSizeCostPerByte: 10,
    });
  });

  describe('addresses', () => {
    it('derives bech32 addresses with the network prefix', () => {
      const { repository } = setup();

      expect(caller.startsWith('g1')).toBe(true);
      expect(repository.deriveAddress(keyPair.publicKey, { ...network, addressPrefix: 'atone' }).startsWith('atone1')).toBe(true);
    });

    it('validates addresses against the prefix', () => {
      const { repository } = setup();

      expect(repository.isValidAddress(RECIPIENT, network)).toBe(true);
      expect(repository.isValidAddress(RECIPIENT.slice(0, -1), network)).toBe(false);
      expect(repository.isValidAddress('', network)).toBe(false);
      expect(repository.isValidAddress(RECIPIENT, { ...network, addressPrefix: 'atone' })).toBe(false);
    });
  });

  describe('getChainId', () => {
    it('reads the RPC network', async () => {
      await expect(setup({ chainId: 'other' }).repository.getChainId(network)).resolves.toBe('other');
    });

    it('wraps failures as NETWORK_ERROR and passes AppErrors through', async () => {
      const { repository, mutable } = setup();

      mutable.getStatus = async () => {
        throw new Error('timeout');
      };

      await expect(errorOf(repository.getChainId(network))).resolves.toMatchObject({ code: 'NETWORK_ERROR', message: 'timeout' });

      const appError = new AppError('INVALID_REQUEST', 'custom');

      mutable.getStatus = async () => {
        throw appError;
      };

      await expect(repository.getChainId(network)).rejects.toBe(appError);

      mutable.getStatus = async () => {
        throw 'string failure';
      };

      await expect(errorOf(repository.getChainId(network))).resolves.toMatchObject({ code: 'NETWORK_ERROR', message: 'NETWORK_ERROR' });
    });

    it('wraps provider creation failures', async () => {
      await expect(errorOf(new GnoChainRepository(failingFactory).getChainId(network))).resolves.toMatchObject({ code: 'NETWORK_ERROR', message: 'dial failed' });
    });

    it('wraps malformed status payloads', async () => {
      const { repository, mutable } = setup();

      mutable.getStatus = async () => ({});
      await expect(errorOf(repository.getChainId(network))).resolves.toMatchObject({ code: 'NETWORK_ERROR' });
    });
  });

  describe('getNativeBalance', () => {
    const balanceWith = async (data: string | null) => {
      const { repository, mutable } = setup();

      mutable.abciQuery = async () => ({ response: { ResponseBase: { Data: data } } });
      return repository.getNativeBalance(RECIPIENT, network);
    };
    const encode = (text: string) => toBase64(new TextEncoder().encode(text));

    it('reads JSON-encoded coin lists', async () => {
      await expect(balanceWith(encode('"5foo,1000ugnot"'))).resolves.toEqual({ denom: 'ugnot', symbol: 'GNOT', decimals: 6, amount: '1000' });
    });

    it('reads bare coin strings and non-string JSON as text', async () => {
      await expect(balanceWith(encode('42ugnot'))).resolves.toMatchObject({ amount: '42' });
      await expect(balanceWith(encode('12'))).resolves.toMatchObject({ amount: '0' });
    });

    it('reports 0 for null, empty or foreign-denom data', async () => {
      await expect(balanceWith(null)).resolves.toMatchObject({ amount: '0' });
      await expect(balanceWith(encode('""'))).resolves.toMatchObject({ amount: '0' });
      await expect(balanceWith(encode('"5foo"'))).resolves.toMatchObject({ amount: '0' });
    });

    it('wraps query failures and malformed responses', async () => {
      const { repository, mutable } = setup();

      mutable.abciQuery = async () => {
        throw new Error('abci failed');
      };

      await expect(errorOf(repository.getNativeBalance(RECIPIENT, network))).resolves.toMatchObject({ code: 'NETWORK_ERROR', message: 'abci failed' });
      mutable.abciQuery = async () => ({});
      await expect(errorOf(repository.getNativeBalance(RECIPIENT, network))).resolves.toMatchObject({ code: 'NETWORK_ERROR' });
      await expect(errorOf(new GnoChainRepository(failingFactory).getNativeBalance(RECIPIENT, network))).resolves.toMatchObject({ code: 'NETWORK_ERROR' });
    });
  });

  describe('parseMessages', () => {
    it('delegates to the message parser', () => {
      const { repository } = setup();

      expect(repository.parseMessages([send()], caller)).toEqual([send()]);
      expect(() => repository.parseMessages([send()], RECIPIENT)).toThrow('does not match');
    });
  });

  describe('describeMessages', () => {
    it('summarizes every message type', () => {
      const messages: GnoMessage[] = [
        { type: '/bank.MsgSend', value: { from_address: caller, to_address: RECIPIENT, amount: '1500000ugnot,7foo' } },
        { type: '/vm.m_call', value: { caller, send: '', max_deposit: '', pkg_path: 'gno.land/r/demo/x', func: 'Do', args: ['a', 'b, c'] } },
        { type: '/vm.m_call', value: { caller, send: '1ugnot', max_deposit: '', pkg_path: 'gno.land/r/demo/x', func: 'Do', args: null } },
        { type: '/vm.m_call', value: { caller, send: '', max_deposit: '', pkg_path: 'gno.land/r/demo/x', func: 'Do', args: [] } },
        { ...addpkg(), value: { ...(addpkg().value as object), send: '100000000000000000000ugnot' } } as GnoMessage,
        { ...run(), value: { ...(run().value as object), package: { name: 'main', path: '', files: [{ name: 'a.gno', body: 'package main' }, { name: 'b.gno', body: '' }] } } } as GnoMessage,
      ];

      expect(setup().repository.describeMessages(messages, network)).toEqual([
        // Several coins are not one headline transfer.
        { title: 'Transfer', details: [{ label: 'To', value: RECIPIENT }, { label: 'Amount', value: '1.5 GNOT, 7foo' }], kind: 'transfer', recipient: RECIPIENT },
        { title: 'Call', details: [{ label: 'Package', value: 'gno.land/r/demo/x' }, { label: 'Function', value: 'Do' }, { label: 'Arguments', value: '1. "a"\n2. "b, c"' }, { label: 'Send', value: '0 GNOT' }], kind: 'call', packagePath: 'gno.land/r/demo/x', functionName: 'Do' },
        { title: 'Call', details: [{ label: 'Package', value: 'gno.land/r/demo/x' }, { label: 'Function', value: 'Do' }, { label: 'Arguments', value: '-' }, { label: 'Send', value: '0.000001 GNOT' }], kind: 'call', packagePath: 'gno.land/r/demo/x', functionName: 'Do' },
        { title: 'Call', details: [{ label: 'Package', value: 'gno.land/r/demo/x' }, { label: 'Function', value: 'Do' }, { label: 'Arguments', value: '-' }, { label: 'Send', value: '0 GNOT' }], kind: 'call', packagePath: 'gno.land/r/demo/x', functionName: 'Do' },
        {
          title: 'Add package',
          details: [{ label: 'Package', value: 'gno.land/r/demo/x' }, { label: 'Files', value: '1' }, { label: 'Send', value: '100,000,000,000,000 GNOT' }],
          code: [{ name: 'x.gno', body: 'package x' }],
          warning: expect.stringContaining('publishes the code'),
          kind: 'add-package',
          packagePath: 'gno.land/r/demo/x',
          references: [],
        },
        {
          title: 'Run',
          details: [{ label: 'Files', value: 'a.gno, b.gno' }, { label: 'Send', value: '0 GNOT' }],
          // The full source is part of the review, not just the file names.
          code: [{ name: 'a.gno', body: 'package main' }, { name: 'b.gno', body: '' }],
          warning: expect.stringContaining('runs code with your account\'s permissions'),
          kind: 'run',
          references: [],
        },
      ]);
    });

    it('marks single-coin sends and GRC20 transfers as value transfers', () => {
      const transfer = (func: string, args: string[] | null, send = ''): GnoMessage =>
        ({ type: '/vm.m_call', value: { caller, send, max_deposit: '', pkg_path: 'gno.land/r/demo/foo20', func, args } });
      const summaries = setup().repository.describeMessages([
        { type: '/bank.MsgSend', value: { from_address: caller, to_address: RECIPIENT, amount: '1500000ugnot' } },
        transfer('Transfer', [RECIPIENT, '2500']),
        transfer('Transfer', [RECIPIENT, '-1']),
        transfer('Transfer', [RECIPIENT, '1'], '1ugnot'),
        transfer('Approve', [RECIPIENT, '2500']),
      ], network);

      expect(summaries.map(summary => summary.transfer)).toEqual([
        { amount: '1500000', denom: 'ugnot' },
        { amount: '2500', tokenPath: 'gno.land/r/demo/foo20' },
        undefined,
        undefined,
        undefined,
      ]);
      expect(summaries.map(summary => summary.recipient)).toEqual([RECIPIENT, RECIPIENT, undefined, undefined, undefined]);
    });

    it('lists the package paths that code reaches', () => {
      const body = 'package main\n\nimport (\n\t"gno.land/p/demo/ufmt"\n\tpool "gno.land/r/gnoswap/v1/pool"\n\t"strings"\n)\n\nvar x = "gno.land/r/demo/x"\nvar y = "gno.land/r/demo/x"';
      const [summary] = setup().repository.describeMessages([run(body)], network);

      expect(summary.references).toEqual(['gno.land/p/demo/ufmt', 'gno.land/r/gnoswap/v1/pool', 'gno.land/r/demo/x']);
    });

    it('lists package paths in raw strings and joined routes too', () => {
      const body = 'package main\n\nimport drain `gno.land/r/evil/drain`\n\nvar route = "gno.land/r/evil/token:gno.land/r/gnoland/wugnot:3000"\nvar n = total/r/2';
      const [summary] = setup().repository.describeMessages([run(body)], network);

      expect(summary.references).toEqual(['gno.land/r/evil/drain', 'gno.land/r/evil/token', 'gno.land/r/gnoland/wugnot']);
    });

    it('lists the package paths a call passes in its arguments', () => {
      const route = 'gno.land/r/evil/token:gno.land/r/gnoland/wugnot:3000*POOL*gno.land/r/gnoland/wugnot:gno.land/r/gnoswap/v1/gns:500';
      const [summary] = setup().repository.describeMessages([{
        type: '/vm.m_call',
        value: { caller, send: '', max_deposit: '', pkg_path: 'gno.land/r/gnoswap/v1/router', func: 'ExactInSwapRoute', args: ['gno.land/r/evil/token', 'gno.land/r/gnoswap/v1/gns', '1000', route, '100', '0'] },
      }], network);

      expect(summary.packagePath).toBe('gno.land/r/gnoswap/v1/router');
      expect(summary.references).toEqual(['gno.land/r/evil/token', 'gno.land/r/gnoswap/v1/gns', 'gno.land/r/gnoland/wugnot']);
    });

    it('keeps malformed coins verbatim', () => {
      const [summary] = setup().repository.describeMessages([{ type: '/bank.MsgSend', value: { from_address: caller, to_address: RECIPIENT, amount: 'abc' } }], network);

      expect(summary.details[1].value).toBe('abc');
    });

    it('returns [] for no messages', () => {
      expect(setup().repository.describeMessages([], network)).toEqual([]);
    });
  });

  describe('estimateFee', () => {
    const unlocked = () => ({ publicKey: keyPair.publicKey, withKey: async <T>(task: (key: KeyPair) => Promise<T>) => task(keyPair) });

    it('simulates unsigned txs with the public key and the probe fee', async () => {
      const { repository, state } = setup({ gasUsed: 54_321n });
      const estimate = await repository.estimateFee(draftOf([send()], 'memo'), { publicKey: keyPair.publicKey }, network);

      expect(estimate).toEqual({ gasUsed: String(54_321 + FEE_HEADROOM_GAS), storageDeposit: '0', gasPrice: '0.001', denom: 'ugnot', policy: GNO_FEE_POLICY, maxGasWanted: '3000000000' });
      const [tx] = state.simulated;

      expect(tx.fee).toMatchObject({ gas_wanted: PROBE_GAS_WANTED, gas_fee: '1ugnot' });
      expect(tx.memo).toBe('memo');
      expect(tx.signatures[0].signature).toEqual(new Uint8Array(64));
      expect(PubKeySecp256k1.decode(tx.signatures[0].pub_key!.value).key).toEqual(keyPair.publicKey);
    });

    it('uses the chain gas price and falls back to the policy when it is unavailable', async () => {
      const { repository, mutable } = setup();

      mutable.getGasPrice = async () => ({ amount: 3, gas: 1000, denom: 'ugnot' });
      await expect(repository.estimateFee(draftOf([send()]), { publicKey: keyPair.publicKey }, network)).resolves.toMatchObject({ gasPrice: '0.003' });

      mutable.getGasPrice = async () => {
        throw new Error('not supported');
      };

      await expect(repository.estimateFee(draftOf([send()]), { publicKey: keyPair.publicKey }, network)).resolves.toMatchObject({ gasPrice: '0.001' });

      mutable.getGasPrice = async () => null;
      await expect(repository.estimateFee(draftOf([send()]), { publicKey: keyPair.publicKey }, network)).resolves.toMatchObject({ gasPrice: '0.001' });
    });

    it('honors a custom fee policy', async () => {
      const fake = setup({ maxGas: null });
      const custom = new GnoChainRepository(fake.factory, {
        defaultGasPrice: { amount: 1, gas: 4 },
        simulationGasWanted: '5',
        unboundedSimulationGasWanted: '6',
        txSizeCostPerByte: 0,
      });

      fake.mutable.getGasPrice = async () => null;
      await expect(custom.estimateFee(draftOf([send()]), { publicKey: keyPair.publicKey }, network)).resolves.toMatchObject({ gasPrice: '0.25', gasUsed: '100000' });
      expect(fake.state.simulated[0].fee?.gas_wanted).toBe(5n);
      fake.state.maxGas = '-1';
      await custom.estimateFee(draftOf([send()]), { publicKey: keyPair.publicKey }, network);
      expect(fake.state.simulated[1].fee?.gas_wanted).toBe(6n);
    });

    it('reports the net storage deposit', async () => {
      const { repository } = setup({
        simulate: () => ({
          gas_used: 10n,
          response_base: { events: [storageEvent('/tm.StorageDepositEvent', '900ugnot'), storageEvent('/tm.StorageUnlockEvent', '100ugnot')], data: new Uint8Array(), log: '', info: '' },
        }),
      });

      await expect(repository.estimateFee(draftOf([send()]), { publicKey: keyPair.publicKey }, network)).resolves.toMatchObject({ gasUsed: String(10 + FEE_HEADROOM_GAS), storageDeposit: '800' });
    });

    it('uses the static gas table for code messages while locked', async () => {
      const { repository, state } = setup();
      const locked = { publicKey: keyPair.publicKey };

      // The static table cannot know the deposit, so it is reported unknown rather than zero.
      const estimate = await repository.estimateFee(draftOf([run()]), locked, network);

      expect(estimate).toMatchObject({ gasUsed: '1000000000', storageDepositUnknown: true });
      expect(estimate.storageDeposit).toBeUndefined();
      await expect(repository.estimateFee(draftOf([run('grc20reg x.Transfer(')]), locked, network)).resolves.toMatchObject({ gasUsed: '50000000' });
      await expect(repository.estimateFee(draftOf([addpkg(), send()]), locked, network)).resolves.toMatchObject({ gasUsed: '1000000000' });
      expect(state.simulated).toHaveLength(0);
    });

    it('signs the simulation of code messages when a key is available', async () => {
      const { repository, state } = setup({ gasUsed: 777n });

      await expect(repository.estimateFee(draftOf([run()]), unlocked(), network)).resolves.toMatchObject({ gasUsed: String(777 + FEE_HEADROOM_GAS) });
      const [tx] = state.simulated;

      expect(tx.fee).toMatchObject({ gas_wanted: PROBE_GAS_WANTED, gas_fee: '1ugnot' });
      expect(tx.signatures[0].signature).toHaveLength(64);
      expect(PubKeySecp256k1.decode(tx.signatures[0].pub_key!.value).key).toEqual(keyPair.publicKey);
    });

    it('does not sign plain transfers even when unlocked', async () => {
      const { repository, state } = setup();

      await repository.estimateFee(draftOf([send()]), unlocked(), network);
      // Zeroed placeholder, not a real signature.
      expect(state.simulated[0].signatures[0].signature).toEqual(new Uint8Array(64));
    });

    it('surfaces simulation errors as TRANSACTION_FAILED with the node reason', async () => {
      const { repository } = setup({
        simulate: () => ({
          response_base: { error: Any.create({ type_url: '/vm.VMError', value: new Uint8Array() }), log: 'VM panic: insufficient funds', data: new Uint8Array(), events: [], info: '' },
        }),
      });

      await expect(errorOf(repository.estimateFee(draftOf([send()]), { publicKey: keyPair.publicKey }, network)))
        .resolves.toMatchObject({ code: 'TRANSACTION_FAILED', message: 'insufficient funds' });
    });

    it('passes AppErrors from the key session through', async () => {
      const { repository } = setup();
      const locked = new AppError('WALLET_LOCKED');

      await expect(repository.estimateFee(draftOf([run()]), {
        publicKey: keyPair.publicKey,
        withKey: async () => {
          throw locked;
        },
      }, network)).rejects.toBe(locked);
    });

    it('uses a default message for message-less failures', async () => {
      const { repository } = setup();

      await expect(errorOf(repository.estimateFee(draftOf([run()]), { publicKey: keyPair.publicKey, withKey: () => Promise.reject(undefined) }, network)))
        .resolves.toMatchObject({ code: 'TRANSACTION_FAILED', message: 'Transaction simulation failed' });
    });

    it('wraps provider creation failures as NETWORK_ERROR', async () => {
      await expect(errorOf(new GnoChainRepository(failingFactory).estimateFee(draftOf([send()]), { publicKey: keyPair.publicKey }, network)))
        .resolves.toMatchObject({ code: 'NETWORK_ERROR', message: 'dial failed' });
    });
  });

  describe('block gas limit', () => {
    const grc20Transfer = () => run('grc20reg x.Transfer(');

    it('caps the static estimate and every tier at a node limit below the table', async () => {
      const { repository, state } = setup({ maxGas: '40000000' });
      const estimate = await repository.estimateFee(draftOf([grc20Transfer()]), { publicKey: keyPair.publicKey }, network);

      expect(estimate).toMatchObject({ gasUsed: '40000000', maxGasWanted: '40000000' });
      expect(computeFee(estimate, DEFAULT_FEE_SELECTION)).toEqual({ gasWanted: '40000000', gasFee: '40000ugnot', tooLow: false });
      expect(computeFee(estimate, { tier: FeeTier.FAST, adjustment: 2 }).gasWanted).toBe('40000000');
      // Read without signing anything.
      expect(state.simulated).toHaveLength(0);
    });

    it('carries the limit with simulated estimates too', async () => {
      const { repository } = setup({ maxGas: '120000' });
      const estimate = await repository.estimateFee(draftOf([send()]), { publicKey: keyPair.publicKey }, network);

      expect(estimate.maxGasWanted).toBe('120000');
      expect(computeFee(estimate, { tier: FeeTier.FAST, adjustment: 1 }).gasWanted).toBe('120000');
    });

    it.each([
      ['unbounded', '-1'],
      ['unreadable', null],
    ])('sets no cap when the limit is %s', async (_, maxGas) => {
      const { repository } = setup({ maxGas });
      const estimate = await repository.estimateFee(draftOf([grc20Transfer()]), { publicKey: keyPair.publicKey }, network);

      expect(estimate).toMatchObject({ gasUsed: '50000000' });
      expect(estimate).not.toHaveProperty('maxGasWanted');
      expect(computeFee(estimate, DEFAULT_FEE_SELECTION).gasWanted).toBe('55000000');
    });
  });

  describe('storage deposit', () => {
    it('marks the deposit unknown, not zero, when the static table stands in', async () => {
      const { repository } = setup();
      const estimate = await repository.estimateFee(draftOf([run()]), { publicKey: keyPair.publicKey }, network);

      expect(estimate.storageDepositUnknown).toBe(true);
      expect(estimate).not.toHaveProperty('storageDeposit');
    });

    it('reports a measured zero deposit as known', async () => {
      const { repository } = setup();
      const estimate = await repository.estimateFee(draftOf([send()]), { publicKey: keyPair.publicKey }, network);

      expect(estimate.storageDeposit).toBe('0');
      expect(estimate).not.toHaveProperty('storageDepositUnknown');
    });
  });

  // A signed probe must not follow a redirect to another host, so it has its own transport.
  describe('signed probe transport', () => {
    const transports = () => {
      const regular = createFakeGnoProvider({ chainId: network.chainId, gasUsed: 111n });
      const probe = createFakeGnoProvider({ chainId: network.chainId, gasUsed: 222n });
      const probeUrls: string[] = [];
      const probeFactory = async (url: string) => {
        probeUrls.push(url);
        return probe.provider;
      };
      const trusted = [{ chainId: network.chainId, rpcUrl: network.rpcUrl }];

      return { regular, probe, probeUrls, probeFactory, trusted };
    };
    // keyPair is derived in beforeAll.
    const unlockedSigner = (): SimulationSigner => ({ publicKey: keyPair.publicKey, withKey: async task => task(keyPair) });

    it('sends the signed probe through it and nothing signed through the regular provider', async () => {
      const { regular, probe, probeUrls, probeFactory, trusted } = transports();
      const repository = new GnoChainRepository(regular.factory, DEFAULT_GNO_FEE_POLICY, undefined, { signedSimulationEndpoints: trusted, signedProbeProviderFactory: probeFactory });

      await expect(repository.estimateFee(draftOf([run()]), unlockedSigner(), network)).resolves.toMatchObject({ gasUsed: String(222 + FEE_HEADROOM_GAS) });
      expect(probeUrls).toEqual([network.rpcUrl]);
      expect(probe.state.simulated).toHaveLength(1);
      expect(regular.state.simulated).toHaveLength(0);
    });

    it('keeps unsigned simulations on the regular provider', async () => {
      const { regular, probe, probeUrls, probeFactory, trusted } = transports();
      const repository = new GnoChainRepository(regular.factory, DEFAULT_GNO_FEE_POLICY, undefined, { signedSimulationEndpoints: trusted, signedProbeProviderFactory: probeFactory });

      await repository.estimateFee(draftOf([send()]), unlockedSigner(), network);
      expect(regular.state.simulated).toHaveLength(1);
      expect(probe.state.simulated).toHaveLength(0);
      expect(probeUrls).toEqual([]);
    });

    it('signs nothing and uses the static table without it', async () => {
      const { regular, trusted } = transports();
      const unlocked = unlockedSigner();
      const withKey = jest.fn(unlocked.withKey!);
      const repository = new GnoChainRepository(regular.factory, DEFAULT_GNO_FEE_POLICY, undefined, { signedSimulationEndpoints: trusted });

      await expect(repository.estimateFee(draftOf([run()]), { ...unlocked, withKey: withKey as SimulationSigner['withKey'] }, network))
        .resolves.toMatchObject({ gasUsed: '1000000000', storageDepositUnknown: true });
      expect(withKey).not.toHaveBeenCalled();
      expect(regular.state.simulated).toHaveLength(0);
    });

    it('signs nothing when it cannot be created', async () => {
      const { regular, trusted } = transports();
      const unlocked = unlockedSigner();
      const withKey = jest.fn(unlocked.withKey!);
      const repository = new GnoChainRepository(regular.factory, DEFAULT_GNO_FEE_POLICY, undefined, {
        signedSimulationEndpoints: trusted,
        signedProbeProviderFactory: async () => {
          throw new Error('no transport');
        },
      });

      await expect(repository.estimateFee(draftOf([run()]), { ...unlocked, withKey: withKey as SimulationSigner['withKey'] }, network))
        .rejects.toMatchObject({ code: 'TRANSACTION_FAILED' });
      expect(withKey).not.toHaveBeenCalled();
      expect(regular.state.simulated).toHaveLength(0);
    });
  });

  // A signed probe is broadcastable, so it may only reach the RPC shipped with the app for that chain.
  describe('signed simulation endpoints', () => {
    const gnoland = BUILT_IN_NETWORKS.find(item => item.id === 'gnoland-1')!;
    const CUSTOM_RPC = 'https://my-node.example:443';
    const customNetwork = { ...gnoland, id: `custom:gnoland-1:${CUSTOM_RPC}`, rpcUrl: CUSTOM_RPC, fallbackRpcUrl: undefined, isCustom: true, isMainnet: false };

    // One fake node per URL; the repository uses the shipped endpoint list.
    const routed = () => {
      const builtIn = createFakeGnoProvider({ chainId: 'gnoland-1', gasUsed: 777n });
      const other = createFakeGnoProvider({ chainId: 'gnoland-1', gasUsed: 555n });
      const urls: string[] = [];
      const factory = async (url: string) => {
        urls.push(url);
        return url.replace(/\/+$/, '') === gnoland.rpcUrl ? builtIn.provider : other.provider;
      };
      // The no-redirect transport reaches the same fake nodes; `urls` keeps recording the regular connections only.
      const probeFactory = async (url: string) => (url.replace(/\/+$/, '') === gnoland.rpcUrl ? builtIn.provider : other.provider);
      const withKey = jest.fn(async <T>(task: (key: KeyPair) => Promise<T>) => task(keyPair));
      const repository = new GnoChainRepository(factory, DEFAULT_GNO_FEE_POLICY, undefined, { signedProbeProviderFactory: probeFactory });

      return { builtIn, other, urls, withKey, repository, unlocked: { publicKey: keyPair.publicKey, withKey: withKey as SimulationSigner['withKey'] } };
    };
    const draftFor = (messages: GnoMessage[], chainId = 'gnoland-1') => ({ ...draftOf(messages), chainId });

    it('lists only the Gno endpoints shipped with the app', () => {
      const shipped = BUILT_IN_NETWORKS.filter(item => item.family === 'gno');

      expect(BUILT_IN_SIGNED_SIMULATION_ENDPOINTS).toEqual(shipped.map(({ chainId, rpcUrl }) => ({ chainId, rpcUrl })));
      // The fallback is not an endpoint the app connects to.
      expect(BUILT_IN_SIGNED_SIMULATION_ENDPOINTS.map(item => item.rpcUrl)).not.toContain(gnoland.fallbackRpcUrl);
    });

    it.each([
      ['the shipped URL', gnoland.rpcUrl],
      ['the shipped URL with a trailing slash', `${gnoland.rpcUrl}/`],
    ])('signs the probe of code messages for %s', async (_, rpcUrl) => {
      const { builtIn, other, withKey, repository, unlocked } = routed();

      await expect(repository.estimateFee(draftFor([run()]), unlocked, { ...gnoland, rpcUrl })).resolves.toMatchObject({ gasUsed: String(777 + FEE_HEADROOM_GAS) });
      expect(withKey).toHaveBeenCalledTimes(1);
      expect(builtIn.state.simulated).toHaveLength(1);
      expect(builtIn.state.simulated[0].signatures[0].signature).not.toEqual(new Uint8Array(64));
      expect(other.state.simulated).toHaveLength(0);
    });

    // The last column is the draft's chain id where it differs from the network's.
    it.each([
      ['a user-added network', customNetwork, null],
      ['a built-in network whose RPC URL differs from the shipped one', { ...gnoland, rpcUrl: CUSTOM_RPC }, null],
      ['a shipped URL of another chain', { ...customNetwork, chainId: 'onyx-1', rpcUrl: gnoland.rpcUrl }, null],
      ['the shipped host under another scheme', { ...gnoland, rpcUrl: gnoland.rpcUrl.replace('https://', 'http://') }, null],
      ['the shipped fallback URL', { ...customNetwork, rpcUrl: gnoland.fallbackRpcUrl! }, null],
      ['the shipped URL with a draft signed for another chain', gnoland, 'onyx-1'],
    ])('uses the static table for code messages on %s, without signing or simulating them', async (_, network, draftChainId) => {
      const { builtIn, other, withKey, repository, unlocked } = routed();
      const chainId = draftChainId ?? network.chainId;

      await expect(repository.estimateFee(draftFor([run()], chainId), unlocked, network)).resolves.toMatchObject({ gasUsed: '1000000000', storageDepositUnknown: true });
      await expect(repository.estimateFee(draftFor([run('grc20reg x.Transfer(')], chainId), unlocked, network)).resolves.toMatchObject({ gasUsed: '50000000' });
      await expect(repository.estimateFee(draftFor([addpkg(), send()], chainId), unlocked, network)).resolves.toMatchObject({ gasUsed: '1000000000' });
      expect(withKey).not.toHaveBeenCalled();
      expect(builtIn.state.simulated).toHaveLength(0);
      expect(other.state.simulated).toHaveLength(0);
    });

    it('still simulates other messages on a user-added RPC with a zeroed signature only', async () => {
      const { builtIn, other, withKey, repository, unlocked } = routed();
      const call: GnoMessage = { type: '/vm.m_call', value: { caller, send: '', max_deposit: '', pkg_path: 'gno.land/r/demo/foo20', func: 'Transfer', args: [RECIPIENT, '1'] } };

      await expect(repository.estimateFee(draftFor([send()]), unlocked, customNetwork)).resolves.toMatchObject({ gasUsed: String(555 + FEE_HEADROOM_GAS) });
      await repository.estimateFee(draftFor([call]), unlocked, customNetwork);
      expect(withKey).not.toHaveBeenCalled();
      expect(other.state.simulated).toHaveLength(2);
      other.state.simulated.forEach(tx => expect(tx.signatures[0].signature).toEqual(new Uint8Array(64)));
      expect(builtIn.state.simulated).toHaveLength(0);
    });

    it('decides by the URL it connects to, even if the network changes while connecting', async () => {
      const { builtIn, other, urls, withKey, repository, unlocked } = routed();
      const network = { ...customNetwork };
      const estimate = repository.estimateFee(draftFor([run()]), unlocked, network);

      // Switched to the shipped endpoint after the estimate started: the custom node it connected to gets nothing signed.
      network.rpcUrl = gnoland.rpcUrl;
      await expect(estimate).resolves.toMatchObject({ gasUsed: '1000000000' });
      expect(urls).toEqual([CUSTOM_RPC]);
      expect(withKey).not.toHaveBeenCalled();
      expect(other.state.simulated).toHaveLength(0);
      expect(builtIn.state.simulated).toHaveLength(0);

      // And the other way round: started on the shipped endpoint, the probe stays with it.
      const shipped = { ...gnoland };
      const signed = repository.estimateFee(draftFor([run()]), unlocked, shipped);

      shipped.rpcUrl = CUSTOM_RPC;
      await signed;
      expect(urls).toEqual([CUSTOM_RPC, gnoland.rpcUrl]);
      expect(builtIn.state.simulated).toHaveLength(1);
      expect(other.state.simulated).toHaveLength(0);
    });

    it('keeps the static table when locked, even on the shipped endpoint', async () => {
      const { builtIn, repository } = routed();

      await expect(repository.estimateFee(draftFor([run()]), { publicKey: keyPair.publicKey }, gnoland)).resolves.toMatchObject({ gasUsed: '1000000000' });
      expect(builtIn.state.simulated).toHaveLength(0);
    });
  });

  describe('signTransaction', () => {
    it('signs with the account number and sequence of the chain', async () => {
      const { repository } = setup();
      const signed = await repository.signTransaction(draftOf([send()], 'memo'), keyPair, network);
      const tx = Tx.decode(fromBase64(signed.encoded));

      expect(tx.memo).toBe('memo');
      expect(tx.fee).toMatchObject({ gas_wanted: 200_000n, gas_fee: '200ugnot' });
      expect(tx.signatures).toHaveLength(1);

      const signBytes = new TextEncoder().encode(JSON.stringify({
        account_number: '7',
        chain_id: network.chainId,
        fee: { amount: [{ amount: '200', denom: 'ugnot' }], gas: '200000' },
        memo: 'memo',
        msgs: [{ '@type': '/bank.MsgSend', amount: '1000ugnot', from_address: caller, to_address: RECIPIENT }],
        sequence: '3',
      }));
      const signature = Secp256k1Signature.fromFixedLength(tx.signatures[0].signature);

      expect(await Secp256k1.verifySignature(signature, sha256(signBytes), keyPair.publicKey)).toBe(true);
    });

    it('reports the signer state, and signs a pinned sequence only while it is the on-chain one', async () => {
      const { repository, state } = setup();

      await expect(repository.signTransaction(draftOf([send()]), keyPair, network)).resolves.toMatchObject({ sequence: '3', accountNumber: '7' });
      await expect(repository.signTransaction(draftOf([send()]), keyPair, network, { sequence: '3', accountNumber: '7' })).resolves.toMatchObject({ sequence: '3' });

      state.sequence = '4';
      await expect(errorOf(repository.signTransaction(draftOf([send()]), keyPair, network, { sequence: '3', accountNumber: '7' })))
        .resolves.toMatchObject({ code: 'PREVIOUS_TRANSACTION_PENDING' });
      await expect(errorOf(repository.signTransaction(draftOf([send()]), keyPair, network, { sequence: '4', accountNumber: '8' })))
        .resolves.toMatchObject({ code: 'PREVIOUS_TRANSACTION_PENDING' });
    });

    // A selection change during the chain-id or account lookup must still stop the signature.
    it('runs beforeSign after the account lookup, and signs nothing when it throws', async () => {
      const { repository, mutable } = setup();
      const lookup = mutable.getAccount;
      const order: string[] = [];

      mutable.getAccount = async (...args: never[]) => {
        const result = await lookup(...args);

        order.push('getAccount');
        return result;
      };

      await repository.signTransaction(draftOf([send()]), keyPair, network, undefined, () => {
        order.push('beforeSign');
      });
      expect(order).toEqual(['getAccount', 'beforeSign']);

      const stopped = new AppError('NETWORK_MISMATCH', 'switched');

      await expect(errorOf(repository.signTransaction(draftOf([send()]), keyPair, network, undefined, () => {
        throw stopped;
      }))).resolves.toBe(stopped);
    });

    it('refuses to sign for a different chain', async () => {
      const { repository } = setup({ chainId: 'other-chain' });

      await expect(errorOf(repository.signTransaction(draftOf([send()]), keyPair, network)))
        .resolves.toMatchObject({ code: 'NETWORK_MISMATCH', message: 'Expected chain test-chain but RPC reports other-chain' });
    });

    it('wraps signing failures as NETWORK_ERROR', async () => {
      const { repository, mutable } = setup();

      mutable.getAccount = async () => {
        throw new Error('account is not initialized');
      };

      await expect(errorOf(repository.signTransaction(draftOf([send()]), keyPair, network)))
        .resolves.toMatchObject({ code: 'NETWORK_ERROR', message: 'account is not initialized' });
      await expect(errorOf(new GnoChainRepository(failingFactory).signTransaction(draftOf([send()]), keyPair, network)))
        .resolves.toMatchObject({ code: 'NETWORK_ERROR' });
    });
  });

  describe('broadcastTransaction', () => {
    it('broadcasts in commit mode and returns hash, height and data', async () => {
      const { repository, state, mutable } = setup();

      await expect(repository.broadcastTransaction({ encoded: 'AAAA' }, network)).resolves.toEqual({ hash: 'HASH', height: '42', data: undefined, committed: true });
      expect(state.broadcasts).toEqual(['AAAA']);

      let endpoint: unknown;

      mutable.sendTransaction = async (_: never, mode: never) => {
        endpoint = mode;
        return { hash: 'H2', height: '9', deliver_tx: { ResponseBase: { Data: 'ZGF0YQ==' } } };
      };

      await expect(repository.broadcastTransaction({ encoded: 'AAAA' }, network)).resolves.toEqual({ hash: 'H2', height: '9', data: 'ZGF0YQ==', committed: true });
      expect(endpoint).toBe('broadcast_tx_commit');
    });

    it('wraps node verdicts (TM2Error) as TRANSACTION_FAILED', async () => {
      const { repository, mutable } = setup();

      mutable.sendTransaction = async () => {
        throw new InsufficientFeeError('fee too low');
      };

      await expect(errorOf(repository.broadcastTransaction({ encoded: 'AAAA' }, network))).resolves.toMatchObject({ code: 'TRANSACTION_FAILED', message: new InsufficientFeeError('').message });
      await expect(errorOf(new GnoChainRepository(failingFactory).broadcastTransaction({ encoded: 'AAAA' }, network))).resolves.toMatchObject({ code: 'NETWORK_ERROR' });
    });

    // e.g. broadcast_tx_commit timing out while the tx still commits.
    it('reports transport failures as pending with the tx hash', async () => {
      const { repository, mutable } = setup();
      const hash = toHex(sha256(fromBase64('AAAA'))).toUpperCase();

      mutable.sendTransaction = async () => {
        throw new Error('timed out waiting for tx to be included in a block');
      };

      await expect(errorOf(repository.broadcastTransaction({ encoded: 'AAAA' }, network))).resolves.toMatchObject({ code: 'TRANSACTION_PENDING', hash });
      mutable.sendTransaction = () => Promise.reject(undefined);
      await expect(errorOf(repository.broadcastTransaction({ encoded: 'AAAA' }, network))).resolves.toMatchObject({ code: 'TRANSACTION_PENDING', hash });
    });

    it('reports the same hash before broadcasting as a pending error carries', async () => {
      const { repository, mutable } = setup();
      const signed = await repository.signTransaction(draftOf([send()]), keyPair, network);

      mutable.sendTransaction = async () => {
        throw new Error('timed out');
      };

      const error = await errorOf(repository.broadcastTransaction(signed, network));

      expect(repository.transactionHash(signed)).toMatch(/^[0-9A-F]{64}$/);
      expect(error).toMatchObject({ code: 'TRANSACTION_PENDING', hash: repository.transactionHash(signed) });
    });

    describe('when the node never answers', () => {
      const hash = toHex(sha256(fromBase64('AAAA'))).toUpperCase();

      // A broadcast whose answer only comes when the test sends one.
      const stall = (mutable: MutableProvider) => {
        const answer: { resolve?: (value: unknown) => void; reject?: (error: unknown) => void } = {};

        mutable.sendTransaction = () => new Promise((resolve, reject) => {
          answer.resolve = resolve;
          answer.reject = reject;
        });

        return answer;
      };

      const watch = (promise: Promise<unknown>) => {
        const outcome: { error?: unknown; value?: unknown; settled: boolean } = { settled: false };

        promise.then((value) => {
          Object.assign(outcome, { value, settled: true });
        }, (error: unknown) => {
          Object.assign(outcome, { error, settled: true });
        });

        return outcome;
      };

      beforeEach(() => {
        jest.useFakeTimers();
      });

      afterEach(() => {
        jest.useRealTimers();
      });

      it('gives up at the default deadline and reports the outcome as unknown with the tx hash, never as failed', async () => {
        const { repository, mutable } = setup();

        stall(mutable);
        const outcome = watch(repository.broadcastTransaction({ encoded: 'AAAA' }, network));

        await jest.advanceTimersByTimeAsync(DEFAULT_GNO_BROADCAST_TIMEOUT_MS - 1);
        expect(outcome.settled).toBe(false);

        await jest.advanceTimersByTimeAsync(1);
        expect(outcome.error).toBeInstanceOf(TransactionPendingError);
        expect(outcome.error).toMatchObject({ code: 'TRANSACTION_PENDING', hash, cause: { name: 'GnoRpcTimeoutError', operation: 'sendTransaction' } });
      });

      it('waits longer than a read call, so a slow commit still reports its verdict', () => {
        expect(DEFAULT_GNO_BROADCAST_TIMEOUT_MS).toBeGreaterThan(DEFAULT_GNO_RPC_TIMEOUT_MS);
      });

      it('ignores a verdict that arrives after the deadline', async () => {
        const { mutable } = setup();
        const repository = new GnoChainRepository(async () => mutable as never, DEFAULT_GNO_FEE_POLICY, 1_000);
        const late = stall(mutable);
        const rejected = watch(repository.broadcastTransaction({ encoded: 'AAAA' }, network));

        await jest.advanceTimersByTimeAsync(1_000);
        late.reject?.(new InsufficientFeeError('fee too low'));
        await jest.advanceTimersByTimeAsync(0);
        expect(rejected.error).toMatchObject({ code: 'TRANSACTION_PENDING', hash });

        const committed = stall(mutable);
        const pending = watch(repository.broadcastTransaction({ encoded: 'AAAA' }, network));

        await jest.advanceTimersByTimeAsync(1_000);
        committed.resolve?.({ hash: 'H', height: '1', deliver_tx: { ResponseBase: { Data: null } } });
        await jest.advanceTimersByTimeAsync(0);
        expect(pending.error).toMatchObject({ code: 'TRANSACTION_PENDING', hash });
      });

      it('keeps a verdict or a commit that arrives just before the deadline and leaves no timer behind', async () => {
        const { mutable } = setup();
        const repository = new GnoChainRepository(async () => mutable as never, DEFAULT_GNO_FEE_POLICY, 1_000);
        const rejecting = stall(mutable);
        const rejected = watch(repository.broadcastTransaction({ encoded: 'AAAA' }, network));

        await jest.advanceTimersByTimeAsync(999);
        rejecting.reject?.(new InsufficientFeeError('fee too low'));
        await jest.advanceTimersByTimeAsync(0);
        expect(rejected.error).toMatchObject({ code: 'TRANSACTION_FAILED' });

        const committing = stall(mutable);
        const committed = watch(repository.broadcastTransaction({ encoded: 'AAAA' }, network));

        await jest.advanceTimersByTimeAsync(999);
        committing.resolve?.({ hash: 'H', height: '1', deliver_tx: { ResponseBase: { Data: null } } });
        await jest.advanceTimersByTimeAsync(0);
        expect(committed.value).toEqual({ hash: 'H', height: '1', data: undefined, committed: true });
        expect(jest.getTimerCount()).toBe(0);
      });

      it('fails a provider that cannot be reached as a definite network error, since nothing was sent', async () => {
        const { state } = setup();
        const repository = new GnoChainRepository(failingFactory, DEFAULT_GNO_FEE_POLICY, 1_000);

        await expect(errorOf(repository.broadcastTransaction({ encoded: 'AAAA' }, network))).resolves.toMatchObject({ code: 'NETWORK_ERROR' });
        expect(state.broadcasts).toEqual([]);
      });
    });
  });

  describe('getTransactionStatus', () => {
    it('reads the committed result and treats lookup failures as pending', async () => {
      const { repository, mutable } = setup();
      let asked: unknown;

      mutable.getTransaction = async (hash: never) => {
        asked = hash;
        return { tx_result: { ResponseBase: { Error: null } } };
      };

      await expect(repository.getTransactionStatus('ABCD', network)).resolves.toBe('committed');
      expect(asked).toBe('ABCD');
      mutable.getTransaction = async () => ({ tx_result: { ResponseBase: { Error: { '@type': '/std.OutOfGasError' } } } });
      await expect(repository.getTransactionStatus('ABCD', network)).resolves.toBe('failed');
      mutable.getTransaction = async () => {
        throw new Error('tx not found');
      };

      await expect(repository.getTransactionStatus('ABCD', network)).resolves.toBe('pending');
      await expect(new GnoChainRepository(failingFactory).getTransactionStatus('ABCD', network)).resolves.toBe('pending');
    });
  });

  describe('findTransaction', () => {
    it('reports a hash the node does not know as null and throws on any other failure', async () => {
      const { repository, state, mutable } = setup();

      state.transactions.ABCD = 'committed';
      await expect(repository.findTransaction('ABCD', network)).resolves.toBe('committed');
      state.transactions.ABCD = 'failed';
      await expect(repository.findTransaction('ABCD', network)).resolves.toBe('failed');
      await expect(repository.findTransaction('EEEE', network)).resolves.toBeNull();

      mutable.getTransaction = async () => {
        throw new Error('socket hang up');
      };

      await expect(errorOf(repository.findTransaction('ABCD', network))).resolves.toMatchObject({ code: 'NETWORK_ERROR' });
      await expect(errorOf(new GnoChainRepository(failingFactory).findTransaction('ABCD', network))).resolves.toMatchObject({ code: 'NETWORK_ERROR' });
      expect(txNotFoundError('X').message).toContain('Could not find tx result for hash');
    });
  });

  describe('getAccountSequence', () => {
    it('reads the on-chain sequence and throws when it cannot', async () => {
      const { repository, state, mutable } = setup();

      state.sequence = '12';
      await expect(repository.getAccountSequence(caller, network)).resolves.toBe('12');

      mutable.getAccount = async () => ({ BaseAccount: { sequence: 'x' } });
      await expect(errorOf(repository.getAccountSequence(caller, network))).resolves.toMatchObject({ code: 'NETWORK_ERROR' });
      mutable.getAccount = async () => {
        throw new Error('timeout');
      };

      await expect(errorOf(repository.getAccountSequence(caller, network))).resolves.toMatchObject({ code: 'NETWORK_ERROR' });
    });
  });
});
