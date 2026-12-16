import { Any } from '@gnolang/gno-js-client';

import { isAppError } from '../../../src/core/errors';
import { buildDappRequestUrl, DappRequestPayload } from '../../../src/deeplink/dapp-protocol';
import { DappTransactionRequest } from '../../../src/domain/dapp';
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

const codeOf = async (run: () => unknown) => {
  const error = await catchError(run);

  return isAppError(error) ? error.code : error;
};

const setup = async (balance = '1000000000ugnot') => {
  const env = createTestContainer();
  const account = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
  const network = env.container.networkService.getCurrentNetwork();
  const address = env.container.accountService.getAddress(account, network);
  const service = env.container.dappService;

  env.container.connectedAppService.touch(ORIGIN, { name: 'Example' }, account.id, network.id);
  env.gno.state.balances[address] = balance;

  const call = (send = '') => ({ type: '/vm.m_call', value: { caller: address, send, pkg_path: 'gno.land/r/demo/board', func: 'CreatePost', args: [] } });
  const run = () => ({ type: '/vm.m_run', value: { caller: address, send: '', package: { name: 'main', path: '', files: [{ name: 'script.gno', body: 'package main\n\nfunc main() {}' }] } } });
  const addpkg = () => ({ type: '/vm.m_addpkg', value: { creator: address, send: '', package: { name: 'x', path: 'gno.land/r/demo/x', files: [{ name: 'x.gno', body: 'package x' }] } } });
  const bankSend = (amount: string) => ({ type: '/bank.MsgSend', value: { from_address: address, to_address: RECIPIENT, amount } });
  const txRequest = (params: DappRequestPayload['params'], method = 'sign-and-broadcast') => service.parseRequestUrl(buildDappRequestUrl({
    version: 1,
    id: 'req-1',
    method,
    callback: `${ORIGIN}/cb`,
    dapp: { name: 'Example' },
    chainId: 'gnoland-1',
    expiresAt: Date.now() + 600_000,
    params,
  } as DappRequestPayload)) as DappTransactionRequest;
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

    it('refuses up front when the balance cannot cover the fee and the deposit', async () => {
      const { gno, call, txRequest, prepare } = await setup(`${ESTIMATED_FEE + 1_499_999}ugnot`);

      gno.state.simulate = withDeposit('1500000ugnot');
      expect(await codeOf(() => prepare(txRequest({ messages: [call()] })))).toBe('INSUFFICIENT_BALANCE');
    });

    it('still prepares when the balance cannot be read; approval checks it again', async () => {
      const { container, call, txRequest, prepare } = await setup();
      const assets = container.chainRegistry.assets(container.networkService.getCurrentNetwork());

      jest.spyOn(assets, 'getBalances').mockRejectedValueOnce(new Error('rpc down'));
      await expect(prepare(txRequest({ messages: [call()] }))).resolves.toBeTruthy();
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

    it('fails closed without signing when the balance cannot be read', async () => {
      const { container, gno, service, call, txRequest, prepare } = await setup();
      const request = txRequest({ messages: [call()] });
      const { context, prepared } = await prepare(request);
      const assets = container.chainRegistry.assets(context.network);
      const withKeyPair = jest.spyOn(container.keyringSession, 'withKeyPair');

      jest.spyOn(assets, 'getBalances').mockRejectedValueOnce(new Error('rpc down'));
      await expect(service.approveTransaction(request, context, prepared)).rejects.toThrow('rpc down');
      expect(withKeyPair).not.toHaveBeenCalled();
      expect(gno.state.broadcasts).toEqual([]);
      expect(service.isProcessed(request)).toBe(false);
    });
  });
});
