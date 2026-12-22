import { Any } from '@gnolang/gno-js-client';

import { isAppError } from '../../../src/core/errors';
import { decodeBase64Url } from '../../../src/deeplink/base64url';
import { buildDappRequestUrl, DappRequestPayload } from '../../../src/deeplink/dapp-protocol';
import { DappTransactionRequest } from '../../../src/domain/dapp';
import { connectSession } from '../../helpers/dapp-session';
import { catchError } from '../../helpers/service-fakes';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

const ORIGIN = 'https://dapp.example.com';
const RECIPIENT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
// Fee the fake node's 100k gas simulation prices at the default tier.
const ESTIMATED_FEE = 111;

const storageEvent = (typeUrl: string, fee: string): Any => {
  const bytes = new TextEncoder().encode(fee);

  return Any.create({ type_url: typeUrl, value: new Uint8Array([0x12, bytes.length, ...bytes]) });
};

const withDeposit = (deposit: string) => () => ({
  gas_used: 100_000n,
  response_base: { events: [storageEvent('/tm.StorageDepositEvent', deposit)], data: new Uint8Array(), log: '', info: '' },
});

const readResponse = (callbackUrl: string | null) =>
  JSON.parse(decodeBase64Url(decodeURIComponent(new URLSearchParams(new URL(callbackUrl ?? '').hash.slice(1)).get('response') ?? '')));

const codeOf = async (run: () => unknown) => {
  const error = await catchError(run);

  return isAppError(error) ? error.code : error;
};

const setup = async (balance = '1000000000ugnot', now?: () => number) => {
  const env = createTestContainer({ now });
  const account = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
  const network = env.container.networkService.getCurrentNetwork();
  const address = env.container.accountService.getAddress(account, network);
  const service = env.container.dappService;

  const session = connectSession(service, `${ORIGIN}/cb`);

  env.gno.state.balances[address] = balance;

  const call = (send = '') => ({ type: '/vm.m_call', value: { caller: address, send, pkg_path: 'gno.land/r/demo/board', func: 'CreatePost', args: [] } });
  const run = () => ({ type: '/vm.m_run', value: { caller: address, send: '', package: { name: 'main', path: '', files: [{ name: 'script.gno', body: 'package main\n\nfunc main() {}' }] } } });
  const addpkg = () => ({ type: '/vm.m_addpkg', value: { creator: address, send: '', package: { name: 'x', path: 'gno.land/r/demo/x', files: [{ name: 'x.gno', body: 'package x' }] } } });
  const bankSend = (amount: string) => ({ type: '/bank.MsgSend', value: { from_address: address, to_address: RECIPIENT, amount } });
  const txRequest = (params: DappRequestPayload['params'], method = 'sign-and-broadcast') => service.parseRequestUrl(buildDappRequestUrl({
    version: 2,
    id: 'req-1',
    method,
    callback: `${ORIGIN}/cb`,
    dapp: { name: 'Example' },
    chainId: 'gnoland-1',
    expiresAt: Date.now() + 600_000,
    params,
  } as DappRequestPayload, session)) as DappTransactionRequest;
  const prepare = async (request: DappTransactionRequest) => {
    const context = service.resolveContext(request);

    return { context, prepared: await service.prepareTransaction(request, context) };
  };

  return { ...env, service, address, call, run, addpkg, bankSend, txRequest, prepare };
};

describe('dApp storage deposit', () => {
  describe('prepareTransaction', () => {
    it('reports the simulated deposit of a call priced by the wallet', async () => {
      const { gno, call, txRequest, prepare } = await setup();

      gno.state.simulate = withDeposit('1500000ugnot');
      const { prepared } = await prepare(txRequest({ messages: [call()] }));

      expect(prepared.storageDeposit).toBe('1500000');
      expect(prepared.storageDepositUnknown).toBeFalsy();
    });

    it('reports the simulated deposit when the dApp sets its own fee', async () => {
      const { gno, call, txRequest, prepare } = await setup();

      gno.state.simulate = withDeposit('1500000ugnot');
      const { prepared } = await prepare(txRequest({ messages: [call()], gasWanted: '500000', gasFee: '600ugnot' }));

      expect(prepared.draft.fee.gasFee).toBe('600ugnot');
      expect(prepared.storageDeposit).toBe('1500000');
      expect(prepared.storageDepositUnknown).toBeFalsy();
    });

    it('reports no deposit when the simulation locks none', async () => {
      const { call, txRequest, prepare } = await setup();
      const { prepared } = await prepare(txRequest({ messages: [call()] }));

      expect(prepared.storageDeposit).toBe('0');
      expect(prepared.storageDepositUnknown).toBeFalsy();
    });

    it.each([
      ['MsgRun', 'run'],
      ['MsgAddPackage', 'addpkg'],
    ] as const)('marks the deposit unknown for a %s priced by the static gas table', async (_, kind) => {
      const env = await setup();
      const { prepared } = await env.prepare(env.txRequest({ messages: [env[kind]()] }));

      expect(env.gno.state.simulated).toEqual([]);
      expect(prepared.storageDepositUnknown).toBe(true);
      expect(prepared.storageDeposit).toBeUndefined();
    });

    it('marks the deposit unknown when the estimate behind a dApp fee fails', async () => {
      const { container, call, txRequest, prepare } = await setup();

      jest.spyOn(container.transactionService, 'estimateFee').mockRejectedValue(new Error('rpc down'));
      const { prepared } = await prepare(txRequest({ messages: [call()], gasWanted: '500000', gasFee: '600ugnot' }));

      expect(prepared.draft.fee.gasFee).toBe('600ugnot');
      expect(prepared.storageDepositUnknown).toBe(true);
    });

    it('keeps a deposit of zero, not unknown, for bank sends whose estimate failed', async () => {
      const { container, bankSend, call, txRequest, prepare } = await setup();

      jest.spyOn(container.transactionService, 'estimateFee').mockRejectedValue(new Error('rpc down'));
      const sends = (await prepare(txRequest({ messages: [bankSend('1000ugnot')], gasWanted: '500000', gasFee: '600ugnot' }))).prepared;

      expect(sends.storageDeposit).toBe('0');
      expect(sends.storageDepositUnknown).toBeFalsy();

      // A call next to it can still lock storage.
      const mixed = (await prepare(txRequest({ messages: [bankSend('1000ugnot'), call()], gasWanted: '500000', gasFee: '600ugnot' }))).prepared;

      expect(mixed.storageDepositUnknown).toBe(true);
    });

    it('prepares without reading the balance, so the check can run again on its own', async () => {
      const { container, call, txRequest, prepare } = await setup();
      const balances = jest.spyOn(container.chainRegistry.assets(container.networkService.getCurrentNetwork()), 'getBalances');

      await prepare(txRequest({ messages: [call()] }));
      expect(balances).not.toHaveBeenCalled();
    });
  });

  describe('checkFunds', () => {
    it('refuses when the balance covers the fee but not the deposit, naming the deposit', async () => {
      const { gno, service, call, txRequest, prepare } = await setup(`${ESTIMATED_FEE + 1_499_999}ugnot`);

      gno.state.simulate = withDeposit('1500000ugnot');
      const { context, prepared } = await prepare(txRequest({ messages: [call()] }));
      const error = await catchError(() => service.checkFunds(prepared, context));

      expect(isAppError(error, 'INSUFFICIENT_BALANCE')).toBe(true);
      expect((error as Error).message).toBe('Insufficient GNOT for the network fee and storage deposit');

      // Topped up: the same prepared request now passes without simulating again.
      gno.state.balances[context.address] = `${ESTIMATED_FEE + 1_500_000}ugnot`;
      await expect(service.checkFunds(prepared, context)).resolves.toBeUndefined();
      expect(gno.state.simulated).toHaveLength(1);
    });

    it('leaves coins in other denoms to the chain', async () => {
      const { gno, service, bankSend, call, txRequest, prepare } = await setup();

      gno.state.simulate = withDeposit('1000ugnot');
      const request = txRequest({ messages: [bankSend('5000000ufoo'), call('7000000ufoo,2000ugnot')] });
      const { context, prepared } = await prepare(request);
      const fee = Number(prepared.draft.fee.gasFee.replace('ugnot', ''));

      gno.state.balances[context.address] = `${fee + 1000 + 2000}ugnot`;
      await expect(service.checkFunds(prepared, context)).resolves.toBeUndefined();
      gno.state.balances[context.address] = `${fee + 1000 + 1999}ugnot`;
      expect(await codeOf(() => service.checkFunds(prepared, context))).toBe('INSUFFICIENT_BALANCE');
    });

    it('keeps a margin beyond the fee and sent coins when the deposit is unknown, as the wallet flows do', async () => {
      const { gno, service, run, txRequest, prepare } = await setup();
      const request = txRequest({ messages: [{ ...run(), value: { ...run().value, send: '2000ugnot' } }] });
      const { context, prepared } = await prepare(request);
      const known = Number(prepared.draft.fee.gasFee.replace('ugnot', '')) + 2000;

      expect(prepared.storageDepositUnknown).toBe(true);
      gno.state.balances[context.address] = `${known}ugnot`;
      const error = await catchError(() => service.checkFunds(prepared, context));

      expect(isAppError(error, 'INSUFFICIENT_BALANCE')).toBe(true);
      expect((error as Error).message).toBe('Insufficient GNOT for the storage deposit');
      expect(await codeOf(() => service.approveTransaction(request, context, prepared))).toBe('INSUFFICIENT_BALANCE');
      expect(gno.state.broadcasts).toEqual([]);

      gno.state.balances[context.address] = `${known + 1}ugnot`;
      await expect(service.checkFunds(prepared, context)).resolves.toBeUndefined();
    });

    it('counts what a batch sends only up to the first message that can pay the signer back', async () => {
      const { gno, service, call, bankSend, txRequest, prepare } = await setup();

      gno.state.simulate = withDeposit('1000ugnot');
      // E.g. a wugnot withdraw, then sending the withdrawn GNOT: the starting balance need not cover the later send.
      const request = txRequest({ messages: [bankSend('2000ugnot'), call('3000ugnot'), bankSend('900000000ugnot')] });
      const { context, prepared } = await prepare(request);
      const fee = Number(prepared.draft.fee.gasFee.replace('ugnot', ''));

      gno.state.balances[context.address] = `${fee + 1000 + 5000}ugnot`;
      await expect(service.checkFunds(prepared, context)).resolves.toBeUndefined();
      gno.state.balances[context.address] = `${fee + 1000 + 4999}ugnot`;
      expect(await codeOf(() => service.checkFunds(prepared, context))).toBe('INSUFFICIENT_BALANCE');

      // Without a VM message in front, every send is known to come out of the starting balance.
      const sends = await prepare(txRequest({ messages: [bankSend('2000ugnot'), bankSend('3000ugnot')] }));

      gno.state.balances[sends.context.address] = `${Number(sends.prepared.draft.fee.gasFee.replace('ugnot', '')) + 4999}ugnot`;
      expect(await codeOf(() => service.checkFunds(sends.prepared, sends.context))).toBe('INSUFFICIENT_BALANCE');
    });

    it('treats a send to the signer as a temporary debit, tracking the peak balance in message order', async () => {
      const { gno, service, address, call, bankSend, txRequest, prepare } = await setup();
      const self = (amount: string) => ({ ...bankSend(amount), value: { ...bankSend(amount).value, to_address: address } });
      const feeOf = (prepared: { draft: { fee: { gasFee: string } } }) => Number(prepared.draft.fee.gasFee.replace('ugnot', ''));
      const covers = async (messages: unknown[], extra: number, deposit?: string) => {
        if (deposit) {
          gno.state.simulate = withDeposit(deposit);
        }

        const { context, prepared } = await prepare(txRequest({ messages: messages as never }));

        gno.state.balances[context.address] = `${feeOf(prepared) + extra}ugnot`;
        return codeOf(() => service.checkFunds(prepared, context));
      };

      // Self-send first: only 800 leaves for good, so fee + 800 is enough.
      expect(await covers([self('800ugnot'), bankSend('800ugnot')], 800)).toBeUndefined();
      expect(await covers([self('800ugnot'), bankSend('800ugnot')], 799)).toBe('INSUFFICIENT_BALANCE');
      // Self-send after the other send: the 800 debited first must still be there to send 800 again.
      expect(await covers([bankSend('800ugnot'), self('800ugnot')], 1600)).toBeUndefined();
      expect(await covers([bankSend('800ugnot'), self('800ugnot')], 1599)).toBe('INSUFFICIENT_BALANCE');
      // A self-send alone needs its amount at that point, though nothing leaves.
      expect(await covers([self('800ugnot')], 800)).toBeUndefined();
      expect(await covers([self('800ugnot')], 799)).toBe('INSUFFICIENT_BALANCE');
      // The deposit is locked later, so it does not stack on the earlier peak.
      expect(await covers([self('800ugnot'), call()], 1000, '1000ugnot')).toBeUndefined();
      expect(await covers([self('1500ugnot'), call()], 1499, '1000ugnot')).toBe('INSUFFICIENT_BALANCE');
    });

    it('needs no margin for bank-only requests, whose deposit is a known zero', async () => {
      const { gno, service, bankSend, txRequest, prepare } = await setup();
      const { context, prepared } = await prepare(txRequest({ messages: [bankSend('5000ugnot')] }));

      gno.state.balances[context.address] = `${Number(prepared.draft.fee.gasFee.replace('ugnot', '')) + 5000}ugnot`;
      await expect(service.checkFunds(prepared, context)).resolves.toBeUndefined();
    });

    it('reads the balance on the requested network when it differs from the selected one', async () => {
      const { container, gno, service, call, txRequest } = await setup();
      const account = container.accountService.getCurrentAccount()!;
      const onyx = container.networkService.findByChainId('onyx-1')!;

      container.connectedAppService.touch(ORIGIN, { name: 'Example' }, account.id, onyx.id);
      const request = { ...txRequest({ messages: [call()] }), chainId: 'onyx-1' };
      const context = service.resolveContext(request);
      const balances = jest.spyOn(container.chainRegistry.assets(onyx), 'getBalances');

      expect(context.requiresNetworkSwitch).toBe(true);
      const prepared = await service.prepareTransaction(request, context);

      gno.state.balances[context.address] = '1000000000ugnot';
      // The fake node serves every network; it must report the requested chain to sign there.
      gno.state.chainId = 'onyx-1';
      await service.checkFunds(prepared, context);
      await service.approveTransaction(request, context, prepared);
      expect(balances).toHaveBeenCalledTimes(2);
      balances.mock.calls.forEach(([address, , network]) => {
        expect(address).toBe(container.accountService.getAddress(account, onyx));
        expect(network.id).toBe('onyx-1');
      });
    });
  });

  describe('approveTransaction', () => {
    it('refuses to sign when the balance covers the fee but not the deposit', async () => {
      const { gno, service, call, txRequest, prepare } = await setup();

      gno.state.simulate = withDeposit('1500000ugnot');
      const request = txRequest({ messages: [call()] });
      const { context, prepared } = await prepare(request);

      // Spent elsewhere after the review: enough for the fee alone.
      gno.state.balances[context.address] = `${ESTIMATED_FEE + 1_499_999}ugnot`;
      expect(await codeOf(() => service.approveTransaction(request, context, prepared))).toBe('INSUFFICIENT_BALANCE');
      expect(gno.state.broadcasts).toEqual([]);
      // A refused approval stays retryable.
      expect(service.isProcessed(request)).toBe(false);

      gno.state.balances[context.address] = `${ESTIMATED_FEE + 1_500_000}ugnot`;
      await service.approveTransaction(request, context, prepared);
      expect(gno.state.broadcasts).toHaveLength(1);
    });

    it('counts the fee-token coins the messages send', async () => {
      const { gno, service, call, bankSend, txRequest, prepare } = await setup();

      gno.state.simulate = withDeposit('1000ugnot');
      const request = txRequest({ messages: [bankSend('2000ugnot'), call('3000ugnot')] });
      const { context, prepared } = await prepare(request);

      gno.state.balances[context.address] = `${Number(prepared.draft.fee.gasFee.replace('ugnot', '')) + 1000 + 5000 - 1}ugnot`;
      expect(await codeOf(() => service.approveTransaction(request, context, prepared))).toBe('INSUFFICIENT_BALANCE');
      expect(gno.state.broadcasts).toEqual([]);
    });

    it('checks sign-only requests too', async () => {
      const { gno, service, call, txRequest, prepare } = await setup();

      gno.state.simulate = withDeposit('1500000ugnot');
      const request = txRequest({ messages: [call()] }, 'sign-transaction');
      const { context, prepared } = await prepare(request);

      gno.state.balances[context.address] = `${ESTIMATED_FEE}ugnot`;
      expect(await codeOf(() => service.approveTransaction(request, context, prepared))).toBe('INSUFFICIENT_BALANCE');
    });

    it('reads the balance after earlier sends are reconciled, so a send that just committed is counted', async () => {
      const { container, gno, service, call, txRequest, prepare } = await setup();

      gno.state.simulate = withDeposit('1500000ugnot');
      const request = txRequest({ messages: [call()] });
      const { context, prepared } = await prepare(request);

      jest.spyOn(container.transactionService, 'reconcilePending').mockImplementation(async () => {
        // The earlier outgoing transaction commits while it is being settled.
        gno.state.balances[context.address] = `${ESTIMATED_FEE + 1_499_999}ugnot`;
        return { status: 'none', settled: [] };
      });
      expect(await codeOf(() => service.approveTransaction(request, context, prepared))).toBe('INSUFFICIENT_BALANCE');
      expect(gno.state.broadcasts).toEqual([]);
      expect(service.isProcessed(request)).toBe(false);
    });

    it.each([
      ['sign-transaction'],
      ['sign-and-broadcast'],
    ])('answers REQUEST_EXPIRED for a %s request that expires while the balance is read', async (method) => {
      let clock = Date.now();
      const { container, gno, service, call, txRequest, prepare } = await setup('1000000000ugnot', () => clock);
      const request = txRequest({ messages: [call()] }, method);
      const { context, prepared } = await prepare(request);
      const assets = container.chainRegistry.assets(context.network);
      const getBalances = assets.getBalances.bind(assets);

      jest.spyOn(assets, 'getBalances').mockImplementationOnce(async (...args) => {
        const balances = await getBalances(...args);

        clock = (request.expiresAt ?? clock) + 1;
        return balances;
      });
      const error = await catchError(() => service.approveTransaction(request, context, prepared));

      expect(isAppError(error, 'REQUEST_EXPIRED')).toBe(true);
      expect(gno.state.broadcasts).toEqual([]);
      expect(service.isProcessed(request)).toBe(false);
    });

    it('fails closed without signing when the balance cannot be read, telling the dApp it was the network', async () => {
      const { container, gno, service, call, txRequest, prepare } = await setup();
      const request = txRequest({ messages: [call()] });
      const { context, prepared } = await prepare(request);
      const assets = container.chainRegistry.assets(context.network);
      const withKeyPair = jest.spyOn(container.keyringSession, 'withKeyPair');

      jest.spyOn(assets, 'getBalances').mockRejectedValueOnce(new Error('rpc down'));
      const error = await catchError(() => service.approveTransaction(request, context, prepared));

      expect(isAppError(error, 'NETWORK_ERROR')).toBe(true);
      expect((error as Error).message).toBe('rpc down');
      expect(withKeyPair).not.toHaveBeenCalled();
      expect(gno.state.broadcasts).toEqual([]);
      expect(service.isProcessed(request)).toBe(false);
      expect(readResponse(service.fail(request, error)).error).toEqual({ code: 'NETWORK_ERROR', message: 'rpc down' });
    });
  });
});
