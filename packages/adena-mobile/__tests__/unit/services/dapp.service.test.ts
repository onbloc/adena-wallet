import { fromBase64 } from '@cosmjs/encoding';
import { Tx } from '@gnolang/tm2-js-client';

import { AppError, AppErrorCode, isAppError, TransactionPendingError } from '../../../src/core/errors';
import { AnswerTarget } from '../../../src/deeplink/answer-target';
import { decodeBase64Url } from '../../../src/deeplink/base64url';
import { buildDappRequestUrl, DappRequestPayload } from '../../../src/deeplink/dapp-protocol';
import { DappRequest, DappSignArbitraryRequest, DappTransactionRequest } from '../../../src/domain/dapp';
import { parseRelayCallbackUrl, relayCallbackUrl } from '../../../src/relay/relay-protocol';
import { DEFAULT_GNO_BROADCAST_TIMEOUT_MS } from '../../../src/repositories/chain/gno/gno-provider';
import { NetworkRepository } from '../../../src/repositories/network.repository';
import { StorageProcessedDappRequestRepository } from '../../../src/repositories/processed-dapp-request.repository';
import { DappService } from '../../../src/services/dapp.service';
import { connectSession, seedSession, TestSession } from '../../helpers/dapp-session';
import { HOSTILE_TEXT } from '../../helpers/hostile-text';
import { catchError, untilCalled } from '../../helpers/service-fakes';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

const ORIGIN = 'https://dapp.example.com';
const RECIPIENT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

const payload = (overrides: Partial<DappRequestPayload> = {}): DappRequestPayload => ({
  version: 2,
  id: 'req-1',
  method: 'connect',
  callback: `${ORIGIN}/cb`,
  dapp: { name: 'Example', icon: `${ORIGIN}/icon.png` },
  ...overrides,
});

const readResponse = (callbackUrl: string | null) =>
  JSON.parse(decodeBase64Url(decodeURIComponent(new URLSearchParams(new URL(callbackUrl ?? '').hash.slice(1)).get('response') ?? '')));

const codeOf = async (run: () => unknown) => {
  const error = await catchError(run);

  return isAppError(error) ? error.code : error;
};

const setup = async ({ connected = true } = {}) => {
  const env = createTestContainer();
  const account = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
  const network = env.container.networkService.getCurrentNetwork();
  const address = env.container.accountService.getAddress(account, network);
  const service = env.container.dappService;

  const session = connected ? connectSession(service, `${ORIGIN}/cb`) : undefined;

  // Enough for the fee of every request below; approval checks the balance.
  env.gno.state.balances[address] = '1000000000ugnot';

  const call = (caller = address) => ({ type: '/vm.m_call', value: { caller, pkg_path: 'gno.land/r/demo/counter', func: 'Increment', args: [] } });
  const txRequest = (overrides: Partial<DappRequestPayload> = {}, params: DappRequestPayload['params'] = { messages: [call()] }) =>
    service.parseRequestUrl(buildDappRequestUrl(payload({ method: 'sign-and-broadcast', chainId: 'gnoland-1', expiresAt: Date.now() + 600_000, params, ...overrides }), session)) as DappTransactionRequest;

  // `using: null` sends the request without a session.
  const signRequest = (params: Record<string, unknown> = {}, overrides: Partial<DappRequestPayload> = {}, using: TestSession | null | undefined = session) =>
    service.parseRequestUrl(buildDappRequestUrl(payload({
      method: 'sign-arbitrary',
      expiresAt: Date.now() + 600_000,
      params: { signer: address, data: 'Sign in to Example', purpose: 'auth/SignIn', ...params } as DappRequestPayload['params'],
      ...overrides,
    }), using ?? undefined)) as DappSignArbitraryRequest;

  return { ...env, service, account, network, address, call, txRequest, signRequest };
};

describe('DappService', () => {
  it('parses request links', async () => {
    const { service } = await setup();

    expect(service.parseRequestUrl(buildDappRequestUrl(payload()))).toMatchObject({ method: 'connect', callbackOrigin: ORIGIN, requestId: 'req-1' });
    expect(await codeOf(() => service.parseRequestUrl('https://evil.example'))).toBe('INVALID_REQUEST');
  });

  describe('resolveContext', () => {
    it('uses the current network when the request names no chain', async () => {
      const { service, account, network, address } = await setup();

      expect(service.resolveContext(service.parseRequestUrl(buildDappRequestUrl(payload())))).toEqual({ network, account, address, requiresNetworkSwitch: false });
    });

    it('flags another configured chain and derives the address there', async () => {
      const { container, service, account } = await setup();
      const context = service.resolveContext(service.parseRequestUrl(buildDappRequestUrl(payload({ chainId: 'onyx-1' }))));

      expect(context).toMatchObject({ requiresNetworkSwitch: true, network: { id: 'onyx-1' } });
      expect(context.address).toBe(container.accountService.getAddress(account, context.network));
    });

    it('rejects unknown chains', async () => {
      const { service } = await setup();

      expect(await codeOf(() => service.resolveContext(service.parseRequestUrl(buildDappRequestUrl(payload({ chainId: 'unknown-9' })))))).toBe('NETWORK_MISMATCH');
    });

    describe('with a custom network that shares a built-in chain id', () => {
      const addCustom = (container: Awaited<ReturnType<typeof setup>>['container']) => {
        const custom = { ...container.networkService.getCurrentNetwork(), id: 'custom-1', networkName: 'My RPC', rpcUrl: 'https://rpc.example.com', isCustom: true };

        (container.networkService as unknown as { networkRepository: NetworkRepository }).networkRepository.saveCustomNetworks([custom]);
        return custom;
      };

      // Approves and leaves the outcome unknown, as a broadcast that timed out does.
      const sendUnconfirmed = async (env: Awaited<ReturnType<typeof setup>>) => {
        const request = env.txRequest();
        const context = env.service.resolveContext(request);
        const { draft } = await env.service.prepareTransaction(request, context);

        jest.spyOn(env.container.transactionService, 'signAndBroadcast').mockImplementation(async (_draft, _account, _network, options) => {
          options?.onSigned?.('hash-1');
          throw new TransactionPendingError('hash-1');
        });
        await catchError(() => env.service.approveTransaction(request, context, { draft }));
      };

      const lookedUpOn = async (env: Awaited<ReturnType<typeof setup>>) => {
        const status = jest.spyOn(env.container.transactionService, 'getTransactionStatus').mockResolvedValue('committed');

        await env.service.reconcile(env.txRequest());
        return status.mock.calls.map(([, network]) => network.id);
      };

      it('keeps the selected custom network', async () => {
        const { container, service, txRequest } = await setup();
        const custom = addCustom(container);

        container.networkService.selectNetwork(custom.id);

        expect(service.resolveContext(txRequest())).toMatchObject({ network: { id: custom.id }, requiresNetworkSwitch: false });
      });

      it('takes the built-in network while another chain is selected', async () => {
        const { container, service, txRequest } = await setup();
        const builtIn = container.networkService.getCurrentNetwork();

        addCustom(container);
        container.networkService.selectNetwork('onyx-1');

        expect(service.resolveContext(txRequest())).toMatchObject({ network: { id: builtIn.id }, requiresNetworkSwitch: true });
      });

      it('looks a sent tx up on the network that signed it after the user switched', async () => {
        const env = await setup();
        const builtIn = env.container.networkService.getCurrentNetwork();
        const custom = addCustom(env.container);

        env.container.networkService.selectNetwork(custom.id);
        await sendUnconfirmed(env);
        env.container.networkService.selectNetwork(builtIn.id);

        expect(await lookedUpOn(env)).toEqual([custom.id]);
      });

      it('falls back to the chain id once the signing network was removed', async () => {
        const env = await setup();
        const builtIn = env.container.networkService.getCurrentNetwork();
        const custom = addCustom(env.container);

        env.container.networkService.selectNetwork(custom.id);
        await sendUnconfirmed(env);
        env.container.networkService.selectNetwork(builtIn.id);
        (env.container.networkService as unknown as { networkRepository: NetworkRepository }).networkRepository.saveCustomNetworks([]);

        expect(await lookedUpOn(env)).toEqual([builtIn.id]);
      });
    });

    it('does not repeat the requested chain id in its refusal', async () => {
      const { service } = await setup();
      const request = service.parseRequestUrl(buildDappRequestUrl(payload({ chainId: 'evil.example\nrestore\u202E' })));
      const error = await catchError(() => service.resolveContext(request));

      expect((error as Error).message).toBe('The requested network is not configured in Adena');
      expect(readResponse(service.fail(request, error)).error.message).toBe('The requested network is not configured in Adena');
    });

    it('does not repeat the origin of an app that is not connected', async () => {
      const { service, txRequest } = await setup({ connected: false });
      const request = { ...txRequest(), callbackOrigin: 'https://evil.example', deepLinkSessionId: 'gone' };
      const relayed = { ...request, accountId: undefined };

      for (const item of [request, relayed]) {
        const error = await catchError(() => service.resolveContext(item));

        expect((error as Error).message).toBe('This app is not connected to this account. Connect the app first.');
      }
    });

    it('requires an account', async () => {
      const { container, service } = await setup();

      container.accountService.clear();
      expect(await codeOf(() => service.resolveContext(service.parseRequestUrl(buildDappRequestUrl(payload()))))).toBe('WALLET_NOT_FOUND');
    });

    it('answers NOT_CONNECTED for transactions from a site that never connected', async () => {
      const { service, txRequest } = await setup({ connected: false });
      const request = txRequest();
      const error = await catchError(() => service.resolveContext(request));

      expect(isAppError(error, 'NOT_CONNECTED')).toBe(true);
      expect(readResponse(service.fail(request, error))).toEqual({ requestId: 'req-1', status: 'failure', error: { code: 'NOT_CONNECTED', message: (error as Error).message } });
      expect((error as Error).message).not.toContain('Account 1');
    });

    it('scopes connections to the account that approved them', async () => {
      const { container, service, txRequest } = await setup();
      const second = await container.accountService.createAccount(container.accountService.getKeyAccounts()[0].keyringId, 'HD_WALLET');

      expect(() => service.resolveContext(txRequest())).not.toThrow();
      container.accountService.selectAccount(second.id);
      expect(await codeOf(() => service.resolveContext(txRequest()))).toBe('NOT_CONNECTED');
    });

    it('answers a relay session request only with the account that approved the session', async () => {
      const { container, service, txRequest } = await setup();
      const first = container.accountService.getCurrentAccount()!;
      const second = await container.accountService.createAccount(container.accountService.getKeyAccounts()[0].keyringId, 'HD_WALLET');
      const relayed = { ...txRequest(), accountId: first.id };

      expect(() => service.resolveContext(relayed)).not.toThrow();

      // Connected on both accounts: the request must still not be signed by the other one.
      container.connectedAppService.touch(relayed.callbackOrigin, relayed.dapp, second.id, container.networkService.getCurrentNetwork().id);
      container.accountService.selectAccount(second.id);
      const error = await catchError(() => service.resolveContext(relayed));

      expect(isAppError(error, 'NOT_CONNECTED')).toBe(true);
      expect((error as Error).message).toBe('This app is connected to another account. Switch to that account in Adena and try again.');
    });

    it('asks to switch to a signing account while a view-only wallet is selected', async () => {
      const { container, service, network, txRequest } = await setup();

      await container.accountService.addWatchAccount('g1manfred47kzduec920z88wfr64ylksmdcedlf5', network, 'moul');
      const connect = service.parseRequestUrl(buildDappRequestUrl(payload()));
      const error = await catchError(() => service.resolveContext(connect));

      expect(isAppError(error, 'VIEW_ONLY_ACCOUNT')).toBe(true);
      expect(await codeOf(() => service.resolveContext(txRequest()))).toBe('VIEW_ONLY_ACCOUNT');
      // The dApp hears the code without the account name.
      expect(readResponse(service.fail(connect, error))).toMatchObject({ status: 'failure', error: { code: 'VIEW_ONLY_ACCOUNT' } });
      expect((error as Error).message).not.toContain('moul');

      container.accountService.selectAccount(container.accountService.getKeyAccounts()[0].id);
      expect(() => service.resolveContext(txRequest())).not.toThrow();
    });

    it('accepts transactions on another network once connected anywhere', async () => {
      const { service, txRequest } = await setup();

      expect(service.resolveContext(txRequest({ chainId: 'onyx-1' }))).toMatchObject({ requiresNetworkSwitch: true });
    });
  });

  describe('approveConnect', () => {
    it('records the app for the account and network and returns the account', async () => {
      const { container, service, account, address } = await setup({ connected: false });
      const request = service.parseRequestUrl(buildDappRequestUrl(payload({ chainId: 'onyx-1' })));
      const response = readResponse(service.approveConnect(request, service.resolveContext(request)));

      expect(response).toEqual({
        requestId: 'req-1',
        status: 'success',
        data: { address, publicKey: account.publicKey, chainId: 'onyx-1', session: { id: expect.any(String), key: expect.any(String) } },
      });
      expect(container.connectedAppService.find(ORIGIN, account.id, 'onyx-1')).toMatchObject({ name: 'Example', icon: `${ORIGIN}/icon.png` });
    });
  });

  describe('sign-arbitrary', () => {
    it('signs the message bound to the callback origin and answers the extension shape', async () => {
      const { service, signRequest, network, container, account } = await setup();
      const request = signRequest();
      const response = readResponse(await service.approveSignArbitrary(request, service.resolveContext(request)));

      expect(response).toMatchObject({
        requestId: 'req-1',
        status: 'success',
        data: {
          signed: {
            chain_id: network.chainId,
            account_number: '0',
            sequence: '0',
            fee: { amount: [], gas: '0' },
            memo: '',
            msgs: [{ type: 'sign/MsgSignData', value: { signer: request.signer, data: 'Sign in to Example', origin: ORIGIN, purpose: 'auth/SignIn' } }],
          },
          signature: { pubKey: { typeUrl: '/tm.PubKeySecp256k1', value: account.publicKey } },
        },
      });
      expect(typeof response.data.signature.signature).toBe('string');
      expect(container.connectedAppService.find(ORIGIN, account.id, network.id)?.lastUsedAt).toBeGreaterThan(0);
      // Answered once: a repeat gets the duplicate answer instead of a new signature.
      expect(service.isProcessed(request)).toBe(true);
      expect(await codeOf(() => service.approveSignArbitrary(request, service.resolveContext(request)))).toBe('DUPLICATE_REQUEST');
    });

    it('refuses, before review, what the extension refuses', async () => {
      const { service, signRequest } = await setup();
      const reason = async (request: DappRequest) => {
        const error = await catchError(() => service.resolveContext(request));

        return isAppError(error) ? [error.code, error.message] : error;
      };

      expect(await reason(signRequest({ signer: RECIPIENT }))).toEqual(['ACCOUNT_MISMATCH', 'signer is not the account currently selected in Adena']);
      expect(await reason(signRequest({ signer: 'cosmos1abc' }))).toEqual(['INVALID_REQUEST', 'signer must be a bech32 address']);
      expect(await reason(signRequest({ data: '' }))).toEqual(['INVALID_REQUEST', 'Arbitrary message signing requires a non-empty message']);
      expect(await reason(signRequest({ data: 'x'.repeat(4097) }))).toEqual(['INVALID_REQUEST', 'data is over 4096 UTF-8 bytes']);
      expect((await reason(signRequest({ purpose: 'has space' })) as string[])[0]).toBe('INVALID_REQUEST');
      expect(await reason(signRequest({}, { callback: 'exampleapp://cb' }, null))).toEqual(['NOT_CONNECTED', 'This app is not connected to this account. Connect the app first.']);
    });

    it('refuses, before review, a network whose chain id verifiers reject', async () => {
      const { container, service, signRequest, network } = await setup();

      jest.spyOn(container.networkService, 'getCurrentNetwork').mockReturnValue({ ...network, chainId: 'chain id' });
      const error = await catchError(() => service.resolveContext(signRequest()));

      expect(isAppError(error, 'INVALID_REQUEST')).toBe(true);
      expect((error as Error).message).toBe('Arbitrary message chain id "chain id" must be 1-50 ASCII letters, digits or . _ / -');
    });

    it('refuses an app without a web origin even once connected', async () => {
      const { container, service, signRequest, keyValueStore, account, network } = await setup();

      container.connectedAppService.touch('exampleapp:', { name: 'Example' }, account.id, network.id);
      const appSession = seedSession(keyValueStore, 'exampleapp:', account.id);
      const error = await catchError(() => service.resolveContext(signRequest({}, { callback: 'exampleapp://cb' }, appSession)));

      expect(isAppError(error, AppErrorCode.INVALID_REQUEST)).toBe(true);
      expect((error as Error).message).toBe('The requesting app has no web origin, so the proof cannot be bound to a site');
    });

    it('refuses an origin the answer does not go back to', async () => {
      const { service, signRequest } = await setup();
      // The origin only claimed: the answer would go elsewhere.
      const claimed = { ...signRequest(), callbackUrl: 'https://elsewhere.example/cb' };
      const error = await catchError(() => service.resolveContext(claimed));

      expect(isAppError(error, AppErrorCode.INVALID_REQUEST)).toBe(true);
      expect((error as Error).message).toBe('The answer does not go back to the requesting site, so the proof cannot be bound to it');
    });

    it('binds a proof asked for over the relay to an origin the site does not take for its own', async () => {
      const { container, signRequest, account } = await setup();
      const service = new DappService(container.networkService, container.accountService, container.transactionService, container.connectedAppService);
      const request = { ...signRequest(), deepLinkSessionId: undefined, callbackUrl: relayCallbackUrl('a'.repeat(64)), accountId: account.id };
      const answer = parseRelayCallbackUrl(await service.approveSignArbitrary(request, service.resolveContext(request)) ?? '');

      expect(answer).toMatchObject({
        topic: 'a'.repeat(64),
        response: { status: 'success', data: { signed: { msgs: [{ value: { origin: ORIGIN.replace('https:', 'adena-relay:') } }] } } },
      });

      // The same id with another message is not signed, nor given the first proof.
      const other = { ...request, data: 'Delete my account' };

      expect(parseRelayCallbackUrl(service.answerDuplicate(other) ?? '')?.response).toMatchObject({ status: 'failure', error: { code: 'INVALID_REQUEST' } });
    });

    it('needs a prior connect like transactions', async () => {
      const { service, signRequest } = await setup({ connected: false });

      expect(await codeOf(() => service.resolveContext(signRequest()))).toBe('NOT_CONNECTED');
    });

    it('lets a failed signature be approved again', async () => {
      const { service, signRequest, container } = await setup();
      const request = signRequest();
      const context = service.resolveContext(request);

      container.walletService.lock();
      expect(await codeOf(() => service.approveSignArbitrary(request, context))).toBe('WALLET_LOCKED');
      expect(service.isProcessed(request)).toBe(false);
    });
  });

  describe('prepareTransaction', () => {
    it('estimates the fee when the dApp gave none', async () => {
      const { service, txRequest } = await setup();
      const request = txRequest();
      const prepared = await service.prepareTransaction(request, service.resolveContext(request));

      expect(prepared.draft.fee).toEqual({ gasWanted: '110253', gasFee: '111ugnot' });
      expect(prepared.estimateFailed).toBeUndefined();
      expect(prepared.summaries.map(summary => summary.title)).toEqual(['Call']);
    });

    it('does not show what the node echoes when a simulation fails', async () => {
      const { service, txRequest, gno } = await setup();

      gno.state.simulate = () => ({
        gas_used: 0n,
        response_base: { error: { type_url: '/abci.StringError', value: new Uint8Array() }, events: [], data: new Uint8Array(), log: `VM panic: ${HOSTILE_TEXT}`, info: '' },
      });
      const request = txRequest();
      const error = await catchError(() => service.prepareTransaction(request, service.resolveContext(request)));

      expect(error).toMatchObject({ code: 'TRANSACTION_FAILED', message: 'The transaction could not be simulated, so it was not sent.' });
      expect(readResponse(service.fail(request, error)).error.message).not.toContain('evil.example');
    });

    it('keeps a well-formed fee requested by the dApp', async () => {
      const { service, txRequest, call, container } = await setup();
      const spy = jest.spyOn(container.transactionService, 'estimateFee');
      const request = txRequest({}, { messages: [call()], gasWanted: '500000', gasFee: '600ugnot', memo: 'from dapp' });
      const prepared = await service.prepareTransaction(request, service.resolveContext(request));

      expect(prepared.draft).toMatchObject({ fee: { gasWanted: '500000', gasFee: '600ugnot' }, memo: 'from dapp' });
      // 600ugnot is over 3x the 111ugnot estimate, so the estimate is returned for a warning.
      expect(spy).toHaveBeenCalled();
      expect(prepared.estimatedFee).toMatchObject({ gasFee: '111ugnot' });
    });

    it('does not flag a dApp fee within 3x the estimate', async () => {
      const { service, txRequest, call } = await setup();
      const request = txRequest({}, { messages: [call()], gasWanted: '500000', gasFee: '333ugnot' });
      const prepared = await service.prepareTransaction(request, service.resolveContext(request));

      expect(prepared.draft.fee.gasFee).toBe('333ugnot');
      expect(prepared.estimatedFee).toBeUndefined();
    });

    it('keeps the dApp fee without a warning when the estimate fails', async () => {
      const { service, txRequest, call, container } = await setup();

      jest.spyOn(container.transactionService, 'estimateFee').mockRejectedValue(new Error('rpc down'));
      const request = txRequest({}, { messages: [call()], gasWanted: '500000', gasFee: '600000ugnot' });
      const prepared = await service.prepareTransaction(request, service.resolveContext(request));

      expect(prepared.draft.fee.gasFee).toBe('600000ugnot');
      expect(prepared.estimatedFee).toBeUndefined();
      expect(prepared.estimateFailed).toBe(true);
    });

    it.each([
      [{ gasWanted: '500000' }],
      [{ gasFee: '600ugnot' }],
      [{ gasWanted: '500000', gasFee: 'lots' }],
      [{ gasWanted: '500000', gasFee: '600uatom' }],
      [{ gasWanted: 'lots', gasFee: '600ugnot' }],
      [{ gasWanted: '0', gasFee: '600ugnot' }],
    ])('estimates when the requested fee is incomplete or malformed: %p', async (fee) => {
      const { service, txRequest, call } = await setup();
      const request = txRequest({}, { messages: [call()], ...fee });

      expect((await service.prepareTransaction(request, service.resolveContext(request))).draft.fee.gasFee).toBe('111ugnot');
    });

    it.each([
      ['without', {}],
      ['with', { gasWanted: '500000', gasFee: '600ugnot' }],
    ])('never signs a code-bearing request while preparing it, %s a dApp fee', async (_, fee) => {
      const { container, service, txRequest, gno, address } = await setup();
      const files = [{ name: 'script.gno', body: 'package main\n\nfunc main() {}' }];
      const messages = [
        { type: '/vm.m_run', value: { caller: address, send: '', package: { name: 'main', path: '', files } } },
        { type: '/vm.m_addpkg', value: { creator: address, send: '', package: { name: 'demo', path: 'gno.land/r/demo/x', files } } },
      ];
      const withKeyPair = jest.spyOn(container.keyringSession, 'withKeyPair');
      const request = txRequest({}, { messages, ...fee });

      expect(container.keyringSession.isUnlocked()).toBe(true);
      const prepared = await service.prepareTransaction(request, service.resolveContext(request));

      expect(withKeyPair).not.toHaveBeenCalled();
      expect(gno.state.simulated).toEqual([]);
      expect(prepared.summaries.map(summary => summary.title)).toEqual(['Run', 'Add package']);
    });

    it('shows the storage deposit cap of a call', async () => {
      const { service, txRequest, call } = await setup();
      const message = call();
      const request = txRequest({}, { messages: [{ ...message, value: { ...message.value, max_deposit: '2000000ugnot' } }] });
      const [summary] = (await service.prepareTransaction(request, service.resolveContext(request))).summaries;

      expect(summary.details).toContainEqual({ label: 'Max deposit', value: '2 GNOT' });
    });

    it('rejects a message with another signer', async () => {
      const { service, txRequest, call } = await setup();
      const request = txRequest({}, { messages: [call(), call(RECIPIENT)] });

      expect(await codeOf(() => service.prepareTransaction(request, service.resolveContext(request)))).toBe('INVALID_REQUEST');
    });

    it('rejects too many messages', async () => {
      const { service, txRequest, call } = await setup();
      const request = txRequest({}, { messages: Array(17).fill(call()) });

      expect(await codeOf(() => service.prepareTransaction(request, service.resolveContext(request)))).toBe('INVALID_REQUEST');
    });
  });

  describe('approveTransaction', () => {
    it('signs and broadcasts, refreshing the connection', async () => {
      const { container, service, txRequest, gno, account, network } = await setup();
      const request = txRequest();
      const context = service.resolveContext(request);
      const { draft } = await service.prepareTransaction(request, context);
      const before = container.connectedAppService.find(ORIGIN, account.id, network.id)?.lastUsedAt ?? 0;
      const response = readResponse(await service.approveTransaction(request, context, { draft }));

      expect(response).toMatchObject({ status: 'success', data: { hash: 'HASH', height: '42' } });
      expect(gno.state.broadcasts).toHaveLength(1);
      expect(container.connectedAppService.find(ORIGIN, account.id, network.id)?.lastUsedAt).toBeGreaterThanOrEqual(before);
    });

    it('refuses to sign once the transport behind a reviewed request is gone', async () => {
      const { container, txRequest } = await setup();
      let active = true;
      const guarded = new DappService(container.networkService, container.accountService, container.transactionService, container.connectedAppService, undefined, Date.now, () => {
        if (!active) {
          throw new AppError(AppErrorCode.NOT_CONNECTED, 'This app was disconnected from Adena. Connect it again to continue.');
        }
      });
      const request = txRequest();
      const context = guarded.resolveContext(request);
      const { draft } = await guarded.prepareTransaction(request, context);

      active = false;
      expect(await codeOf(() => guarded.approveTransaction(request, context, { draft }))).toBe('NOT_CONNECTED');
      expect(guarded.isProcessed(request)).toBe(false);
      expect(await codeOf(() => guarded.resolveContext(request))).toBe('NOT_CONNECTED');
    });

    it('answers nobody without a callback and keeps the broadcast for the app', async () => {
      const { service, txRequest, gno } = await setup();
      const request = txRequest({ callback: undefined, dapp: { name: 'Example', url: `${ORIGIN}/swap` } });
      const context = service.resolveContext(request);
      const { draft } = await service.prepareTransaction(request, context);

      expect(service.broadcastOf(request)).toBeUndefined();
      expect(await service.approveTransaction(request, context, { draft })).toBeNull();
      expect(service.broadcastOf(request)).toMatchObject({ hash: 'HASH', height: '42' });
      expect(service.answerDuplicate(request)).toBeNull();
      expect(service.reject(request)).toBeNull();
      expect(gno.state.broadcasts).toHaveLength(1);
    });

    it('only signs for sign-transaction requests', async () => {
      const { service, txRequest, gno, address } = await setup();
      const request = txRequest({ method: 'sign-transaction' });
      const context = service.resolveContext(request);
      const { draft } = await service.prepareTransaction(request, context);
      const response = readResponse(await service.approveTransaction(request, context, { draft }));

      expect(response.data.address).toBe(address);
      expect(Tx.decode(fromBase64(response.data.signedTx)).signatures).toHaveLength(1);
      expect(gno.state.broadcasts).toEqual([]);
    });

    it('cannot sign while the wallet is locked', async () => {
      const { container, service, txRequest } = await setup();
      const request = txRequest();
      const context = service.resolveContext(request);
      const { draft } = await service.prepareTransaction(request, context);

      container.walletService.lock();
      expect(await codeOf(() => service.approveTransaction(request, context, { draft }))).toBe('WALLET_LOCKED');
    });
  });

  describe('approving once', () => {
    it('lets only one of two sheets for the same request sign and broadcast', async () => {
      const { service, txRequest, gno } = await setup();
      const first = txRequest();
      const second = txRequest();
      const context = service.resolveContext(first);
      const { draft } = await service.prepareTransaction(first, context);
      const results = await Promise.allSettled([
        service.approveTransaction(first, context, { draft }),
        service.approveTransaction(second, context, { draft }),
      ]);

      expect(results.map(result => result.status)).toEqual(['fulfilled', 'rejected']);
      expect(isAppError((results[1] as PromiseRejectedResult).reason, 'DUPLICATE_REQUEST')).toBe(true);
      expect(gno.state.broadcasts).toHaveLength(1);
    });

    it('keeps a definitely failed approval retryable', async () => {
      const { container, service, txRequest, gno } = await setup();
      const request = txRequest();
      const context = service.resolveContext(request);
      const { draft } = await service.prepareTransaction(request, context);

      container.walletService.lock();
      expect(await codeOf(() => service.approveTransaction(request, context, { draft }))).toBe('WALLET_LOCKED');
      expect(service.isProcessed(request)).toBe(false);
      await container.walletService.unlock(TEST_PASSWORD);
      await service.approveTransaction(request, context, { draft });
      expect(gno.state.broadcasts).toHaveLength(1);
    });

    it('blocks a second approval after an unknown broadcast outcome', async () => {
      const { container, service, txRequest } = await setup();
      const request = txRequest();
      const context = service.resolveContext(request);
      const { draft } = await service.prepareTransaction(request, context);
      const broadcast = jest.spyOn(container.transactionService, 'signAndBroadcast').mockRejectedValue(new TransactionPendingError('HASH'));

      expect(await codeOf(() => service.approveTransaction(request, context, { draft }))).toBe('TRANSACTION_PENDING');
      expect(await codeOf(() => service.approveTransaction(txRequest(), context, { draft }))).toBe('DUPLICATE_REQUEST');
      expect(broadcast).toHaveBeenCalledTimes(1);
    });

    const timedOut = async () => {
      const { gno, service, txRequest, ...env } = await setup();
      const context = service.resolveContext(txRequest());
      const { draft } = await service.prepareTransaction(txRequest(), context);
      const respond = gno.provider.sendTransaction;

      gno.provider.sendTransaction = (encoded: string) => new Promise<never>(() => {
        gno.state.broadcasts.push(encoded);
      });

      try {
        jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
        const approval = catchError(() => service.approveTransaction(txRequest(), context, { draft }));

        await jest.advanceTimersByTimeAsync(DEFAULT_GNO_BROADCAST_TIMEOUT_MS);
        const error = await approval;

        return { ...env, gno, service, txRequest, context, draft, error, hash: env.container.chainRegistry.forNetwork(context.network).transactionHash({ encoded: gno.state.broadcasts[0] }) };
      }
      finally {
        jest.useRealTimers();
        gno.provider.sendTransaction = respond;
      }
    };

    it('answers a broadcast the node never answers with its hash once the wait ends, and never broadcasts it again', async () => {
      const { gno, service, txRequest, context, draft, error, hash } = await timedOut();

      expect(error).toMatchObject({ code: 'TRANSACTION_PENDING', hash });
      expect(readResponse(service.fail(txRequest(), error))).toMatchObject({ status: 'failure', error: { code: 'TRANSACTION_PENDING' }, data: { hash } });
      expect(await codeOf(() => service.approveTransaction(txRequest(), context, { draft }))).toBe('DUPLICATE_REQUEST');
      expect(readResponse(service.answerDuplicate(txRequest()))).toMatchObject({ error: { code: 'TRANSACTION_PENDING' }, data: { hash } });
      expect(gno.state.broadcasts).toHaveLength(1);
    });

    it.each(['committed', 'failed'] as const)('lets a new request send once a timed-out broadcast settles as %s, with no send screen opened', async (status) => {
      const { gno, service, txRequest, context, draft, hash } = await timedOut();

      gno.state.transactions[hash] = status;
      expect(readResponse(await service.approveTransaction(txRequest({ id: 'req-2' }), context, { draft }))).toMatchObject({ requestId: 'req-2', status: 'success' });
      expect(gno.state.broadcasts).toHaveLength(2);
    });

    it('keeps blocking a new request while a timed-out broadcast is still unknown', async () => {
      const { gno, service, txRequest, context, draft } = await timedOut();

      expect(await codeOf(() => service.approveTransaction(txRequest({ id: 'req-2' }), context, { draft }))).toBe('PREVIOUS_TRANSACTION_PENDING');
      expect(gno.state.broadcasts).toHaveLength(1);
    });
  });

  describe('expiry', () => {
    it('refuses to approve a request that expired during review', async () => {
      let clock = Date.now();
      const env = createTestContainer({ now: () => clock });
      const account = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
      const network = env.container.networkService.getCurrentNetwork();
      const service = env.container.dappService;
      const caller = env.container.accountService.getAddress(account, network);
      const expiresAt = Date.now() + 60_000;

      env.gno.state.balances[caller] = '1000000000ugnot';

      const session = connectSession(service, `${ORIGIN}/cb`);
      const connect = service.parseRequestUrl(buildDappRequestUrl(payload({ expiresAt })));
      const tx = service.parseRequestUrl(buildDappRequestUrl(payload({
        id: 'req-2',
        method: 'sign-and-broadcast',
        chainId: 'gnoland-1',
        expiresAt,
        params: { messages: [{ type: '/vm.m_call', value: { caller, pkg_path: 'gno.land/r/demo/counter', func: 'Increment', args: [] } }] },
      }), session)) as DappTransactionRequest;
      const context = service.resolveContext(tx);
      const { draft } = await service.prepareTransaction(tx, context);

      clock = expiresAt + 1;
      expect(await codeOf(() => service.approveConnect(connect, context))).toBe('REQUEST_EXPIRED');
      expect(await codeOf(() => service.approveTransaction(tx, context, { draft }))).toBe('REQUEST_EXPIRED');
      expect(env.gno.state.broadcasts).toEqual([]);
      expect(readResponse(service.fail(tx, await catchError(() => service.approveTransaction(tx, context, { draft })))).error.code).toBe('REQUEST_EXPIRED');
    });
  });

  describe('failure responses', () => {
    it('rejects with USER_REJECTED', async () => {
      const { service } = await setup();

      expect(readResponse(service.reject(service.parseRequestUrl(buildDappRequestUrl(payload()))))).toEqual({
        requestId: 'req-1', status: 'failure', error: { code: 'USER_REJECTED', message: 'User rejected the request' },
      });
    });

    it('maps unknown errors to TRANSACTION_FAILED', async () => {
      const { service } = await setup();
      const request = (id: string) => service.parseRequestUrl(buildDappRequestUrl(payload({ id })));

      expect(readResponse(service.fail(request('a'), new AppError('INSUFFICIENT_BALANCE', 'Not enough'))).error).toEqual({ code: 'INSUFFICIENT_BALANCE', message: 'Not enough' });
      expect(readResponse(service.fail(request('b'), new Error('rpc down at http://10.0.0.1'))).error).toEqual({ code: 'UNEXPECTED_ERROR', message: 'The request could not be completed' });
      expect(readResponse(service.fail(request('c'), 'weird')).error).toEqual({ code: 'UNEXPECTED_ERROR', message: 'The request could not be completed' });
      // A failure of a request that never reached approval is not remembered: the next answer is its own.
      expect(readResponse(service.fail(request('a'), 'weird')).error).toEqual({ code: 'UNEXPECTED_ERROR', message: 'The request could not be completed' });
      expect(service.isProcessed(request('a'))).toBe(false);
    });

    it('keeps the code and hash of an unknown broadcast outcome', async () => {
      const { service } = await setup();
      const request = service.parseRequestUrl(buildDappRequestUrl(payload()));

      expect(readResponse(service.fail(request, new TransactionPendingError('HASH')))).toMatchObject({
        status: 'failure', error: { code: 'TRANSACTION_PENDING' }, data: { hash: 'HASH' },
      });
    });

    it('answers crashes generically', async () => {
      const { service } = await setup();
      const request = service.parseRequestUrl(buildDappRequestUrl(payload()));

      expect(readResponse(service.failUnexpected(request)).error).toEqual({ code: 'UNEXPECTED_ERROR', message: 'The request could not be completed' });
    });
  });

  describe('processed requests', () => {
    it('remembers answered requests per origin and answers duplicates with an error', async () => {
      const { service } = await setup();
      const request = service.parseRequestUrl(buildDappRequestUrl(payload()));
      const otherOrigin = service.parseRequestUrl(buildDappRequestUrl(payload({ callback: 'https://other.example.com/cb' })));

      expect(service.isProcessed(request)).toBe(false);
      // The user's rejection is final for this request.
      service.reject(request);
      expect(service.isProcessed(service.parseRequestUrl(buildDappRequestUrl(payload())))).toBe(true);
      expect(service.isProcessed(otherOrigin)).toBe(false);
      expect(readResponse(service.answerDuplicate(request))).toEqual({
        requestId: 'req-1', status: 'failure', error: { code: 'USER_REJECTED', message: 'User rejected the request' },
      });
      expect(isAppError(await catchError(() => service.approveConnect(request, service.resolveContext(request))), 'DUPLICATE_REQUEST')).toBe(true);
      service.approveConnect(otherOrigin, service.resolveContext(otherOrigin));
      expect(readResponse(service.answerDuplicate(otherOrigin))).toMatchObject({ error: { code: 'DUPLICATE_REQUEST', message: 'This request was already answered.' } });
      expect(readResponse(service.reject(otherOrigin))).toMatchObject({ error: { code: 'DUPLICATE_REQUEST' } });
    });

    it('answers a duplicate of a pending broadcast with its hash', async () => {
      const { container, service, txRequest } = await setup();
      const request = txRequest();
      const context = service.resolveContext(request);
      const { draft } = await service.prepareTransaction(request, context);

      jest.spyOn(container.transactionService, 'signAndBroadcast').mockRejectedValue(new TransactionPendingError('HASH'));
      await catchError(() => service.approveTransaction(request, context, { draft }));
      // The screen was requeued without answering; the replay must still carry the hash.
      expect(readResponse(service.answerDuplicate(txRequest()))).toEqual({
        requestId: 'req-1', status: 'failure', error: { code: 'TRANSACTION_PENDING', message: 'The transaction was sent but not confirmed yet' }, data: { hash: 'HASH' },
      });
      expect(readResponse(service.fail(request, await catchError(() => service.approveTransaction(txRequest(), context, { draft }))))).toMatchObject({
        error: { code: 'TRANSACTION_PENDING' }, data: { hash: 'HASH' },
      });
    });

    it('replays a broadcast result whose callback never opened', async () => {
      const { service, txRequest, keyValueStore, account } = await setup();
      const request = txRequest();
      const context = service.resolveContext(request);
      const { draft } = await service.prepareTransaction(request, context);

      await service.approveTransaction(request, context, { draft });
      expect(readResponse(service.answerDuplicate(txRequest()))).toEqual({
        requestId: 'req-1', status: 'success', data: { hash: 'HASH', height: '42', committed: expect.any(Boolean) },
      });
      expect(new StorageProcessedDappRequestRepository(keyValueStore).get(JSON.stringify([ORIGIN, 'req-1', 'deep-link', account.id]))).toMatchObject({ state: 'done', tx: { hash: 'HASH' } });
    });

    it('tells a second sheet the request is still being processed, without overwriting it', async () => {
      const { container, service, txRequest } = await setup();
      const request = txRequest();
      const context = service.resolveContext(request);
      const { draft } = await service.prepareTransaction(request, context);
      let settle: (result: { hash: string; height: string; committed: boolean }) => void = () => undefined;

      const signAndBroadcast = jest.spyOn(container.transactionService, 'signAndBroadcast').mockImplementation(() => new Promise((resolve) => {
        settle = resolve;
      }));
      const first = service.approveTransaction(request, context, { draft });
      const second = txRequest();

      expect(readResponse(service.answerDuplicate(second))).toEqual({
        requestId: 'req-1', status: 'failure', error: { code: 'REQUEST_IN_PROGRESS', message: 'This request is still being processed. Wait for its result.' },
      });
      expect(readResponse(service.reject(second)).error.code).toBe('REQUEST_IN_PROGRESS');
      expect(readResponse(service.fail(second, await catchError(() => service.approveTransaction(second, context, { draft })))).error.code).toBe('REQUEST_IN_PROGRESS');

      // Earlier txs are checked on chain before signing starts.
      await untilCalled(signAndBroadcast);
      settle({ hash: 'HASH', height: '7', committed: true });
      expect(readResponse(await first)).toMatchObject({ status: 'success', data: { hash: 'HASH' } });
      expect(readResponse(service.answerDuplicate(second))).toMatchObject({ status: 'success', data: { hash: 'HASH', height: '7', committed: true } });
    });

    it('keeps signed bytes and account data out of storage', async () => {
      const { service, txRequest, keyValueStore, address } = await setup();
      const connect = service.parseRequestUrl(buildDappRequestUrl(payload({ id: 'req-c' })));
      const request = txRequest({ method: 'sign-transaction' });
      const context = service.resolveContext(request);
      const { draft } = await service.prepareTransaction(request, context);
      const signed = readResponse(await service.approveTransaction(request, context, { draft }));

      service.approveConnect(connect, service.resolveContext(connect));
      const stored = keyValueStore.getString('processed-dapp-requests') ?? '';

      expect(stored).not.toContain(signed.data.signedTx);
      expect(stored).not.toContain(address);
      expect(readResponse(service.answerDuplicate(txRequest({ method: 'sign-transaction' })))).toEqual({
        requestId: 'req-1', status: 'failure', error: { code: 'DUPLICATE_REQUEST', message: 'This request was already answered.' },
      });
    });

    it('keeps the outcome of a relay request to the account of its session', async () => {
      const { container, txRequest, gno, account } = await setup();
      // Without the relay session check: only the processed-request scoping is under test.
      const service = new DappService(container.networkService, container.accountService, container.transactionService, container.connectedAppService);
      const relayed = (topic: string, accountId: string) => ({ ...txRequest(), deepLinkSessionId: undefined, callbackUrl: relayCallbackUrl(topic), accountId });
      const viaA = relayed('a'.repeat(64), account.id);
      // The same app's session on another account reuses the id.
      const otherAccount = relayed('b'.repeat(64), 'other-account');
      const context = service.resolveContext(viaA);
      const { draft } = await service.prepareTransaction(viaA, context);

      expect(parseRelayCallbackUrl(await service.approveTransaction(viaA, context, { draft }) ?? '')?.response).toMatchObject({ status: 'success' });
      expect(service.isProcessed(viaA)).toBe(true);

      expect(service.isProcessed(otherAccount)).toBe(false);
      // A deep link session of the same account keeps its own record.
      expect(service.isProcessed(txRequest())).toBe(false);
      expect(service.broadcastOf(otherAccount)).toBeUndefined();
      expect(parseRelayCallbackUrl(service.reject(otherAccount) ?? '')?.response).toMatchObject({ status: 'failure', error: { code: 'USER_REJECTED' } });
      expect(parseRelayCallbackUrl(service.answerDuplicate(viaA) ?? '')?.response).toMatchObject({ status: 'success', data: { hash: 'HASH' } });
      expect(gno.state.broadcasts).toHaveLength(1);
    });

    it('answers a request repeated after re-pairing with the first outcome instead of broadcasting again', async () => {
      const { container, txRequest, gno, account } = await setup();
      const service = new DappService(container.networkService, container.accountService, container.transactionService, container.connectedAppService);
      const first = { ...txRequest(), deepLinkSessionId: undefined, callbackUrl: relayCallbackUrl('a'.repeat(64)), accountId: account.id };
      const repaired = { ...first, callbackUrl: relayCallbackUrl('c'.repeat(64)) };
      const context = service.resolveContext(first);
      const { draft } = await service.prepareTransaction(first, context);

      await service.approveTransaction(first, context, { draft });

      expect(service.isProcessed(repaired)).toBe(true);
      expect(parseRelayCallbackUrl(service.answerDuplicate(repaired) ?? '')).toMatchObject({
        topic: 'c'.repeat(64), response: { status: 'success', data: { hash: 'HASH' } },
      });
      expect(await codeOf(() => service.approveTransaction(repaired, context, { draft }))).toBe('DUPLICATE_REQUEST');
      expect(gno.state.broadcasts).toHaveLength(1);
    });

    it('refuses a relay request that reuses an id for another transaction, but not a retry of the same one', async () => {
      const { container, txRequest, account, gno } = await setup();
      const service = new DappService(container.networkService, container.accountService, container.transactionService, container.connectedAppService);
      const first = { ...txRequest(), deepLinkSessionId: undefined, callbackUrl: relayCallbackUrl('a'.repeat(64)), accountId: account.id };
      const context = service.resolveContext(first);
      const { draft } = await service.prepareTransaction(first, context);
      const answerTo = (request: DappRequest) => parseRelayCallbackUrl(service.answerDuplicate(request) ?? '')?.response;
      const reused = {
        error: { code: 'INVALID_REQUEST', message: 'This request id was already used for another request. Send it with a new id.' },
        status: 'failure',
      };

      await service.approveTransaction(first, context, { draft });

      for (const other of [{ ...first, memo: 'another' }, { ...first, messages: [...first.messages, ...first.messages] }, { ...first, chainId: 'other' }]) {
        // Not asked again: approving it could broadcast a second transaction under the id.
        expect(service.isProcessed(other)).toBe(true);
        expect(answerTo(other)).toMatchObject(reused);
        expect(parseRelayCallbackUrl(service.reject(other) ?? '')?.response).toMatchObject(reused);
        expect(service.broadcastOf(other)).toBeUndefined();
      }

      // The same transaction, re-serialized or with a new fee, keeps its outcome.
      const reordered = (first.messages as Record<string, unknown>[]).map(message => Object.fromEntries(Object.entries(message).reverse()));

      expect(answerTo({ ...first, messages: reordered, gasFee: '2ugnot', gasWanted: '2' })).toMatchObject({ status: 'success', data: { hash: 'HASH' } });
      expect(gno.state.broadcasts).toHaveLength(1);
    });

    it('keeps connect requests of different pairings apart', async () => {
      const { container, service } = await setup();
      const connect = (topic: string) => ({ ...service.parseRequestUrl(buildDappRequestUrl(payload({ id: 'p1' }))), callbackUrl: relayCallbackUrl(topic) });
      const guarded = new DappService(container.networkService, container.accountService, container.transactionService, container.connectedAppService);

      guarded.approveConnect(connect('a'.repeat(64)), guarded.resolveContext(connect('a'.repeat(64))));
      expect(guarded.isProcessed(connect('a'.repeat(64)))).toBe(true);
      expect(guarded.isProcessed(connect('b'.repeat(64)))).toBe(false);
    });

    it('records a deep link connect apart from the origin and id key of protocol v1', async () => {
      const env = await setup({ connected: false });
      const request = env.service.parseRequestUrl(buildDappRequestUrl(payload()));

      env.service.approveConnect(request, env.service.resolveContext(request));
      expect(JSON.parse(env.keyValueStore.getString('processed-dapp-requests') ?? '[]')).toMatchObject([{ key: JSON.stringify([ORIGIN, 'req-1', 'connect']) }]);
    });

    it('persists processed requests in storage', async () => {
      const env = await setup();
      const request = env.service.parseRequestUrl(buildDappRequestUrl(payload()));

      env.service.approveConnect(request, env.service.resolveContext(request));
      expect(env.keyValueStore.getString('processed-dapp-requests')).toContain('req-1');
    });
  });

  describe('caller package', () => {
    it('attaches a well-formed Android caller package only', async () => {
      const { service } = await setup();
      const url = buildDappRequestUrl(payload());

      expect(service.parseRequestUrl(url, 'com.android.chrome').callerPackage).toBe('com.android.chrome');
      expect(service.parseRequestUrl(url, 'not a package').callerPackage).toBeUndefined();
      expect(service.parseRequestUrl(url).callerPackage).toBeUndefined();
    });

    it('scopes a connection to the caller package that connected', async () => {
      const { service, call, container, account, network } = await setup({ connected: false });
      const session = connectSession(service, `${ORIGIN}/cb`, 'com.example.wallet');
      const tx = (id: string, callerPackage?: string) => service.parseRequestUrl(buildDappRequestUrl(payload({
        id, method: 'sign-and-broadcast', chainId: 'gnoland-1', expiresAt: Date.now() + 600_000, params: { messages: [call()] },
      }), session), callerPackage);

      expect(() => service.resolveContext(tx('tx-1', 'com.example.wallet'))).not.toThrow();
      expect(await codeOf(() => service.resolveContext(tx('tx-2', 'com.evil.app')))).toBe('NOT_CONNECTED');
      expect(await codeOf(() => service.resolveContext(tx('tx-3')))).toBe('NOT_CONNECTED');
      expect(container.connectedAppService.find(ORIGIN, account.id, network.id, 'com.example.wallet')).toMatchObject({ callerPackage: 'com.example.wallet' });
    });
  });

  describe('signed transaction delivery', () => {
    const APP_CALLBACK = 'exampleapp://cb';

    // A connected app-scheme dApp; `callerPackage` is the Android launcher that connected it (none on iOS).
    // `pinned` stands in for the platform check of whether only the requester can open the answer.
    const setupApp = async (callerPackage?: string) => {
      const env = await setup({ connected: false });
      const pinned = jest.fn((_target: AnswerTarget) => false);
      const service = new DappService(
        env.container.networkService, env.container.accountService, env.container.transactionService, env.container.connectedAppService,
        undefined, Date.now, () => undefined, undefined, pinned, undefined, undefined,
        // The launcher opened the scheme when it connected.
        ({ callerPackage }) => ({ callerPackage }),
      );

      let session = connectSession(service, APP_CALLBACK, callerPackage);
      const adopt = (next: TestSession): void => {
        session = next;
      };
      const appTx = (overrides: Partial<DappRequestPayload> = {}, caller = callerPackage) => service.parseRequestUrl(buildDappRequestUrl(payload({
        method: 'sign-transaction',
        callback: APP_CALLBACK,
        chainId: 'gnoland-1',
        expiresAt: Date.now() + 600_000,
        params: { messages: [env.call()] },
        ...overrides,
      }), session), caller) as DappTransactionRequest;

      return { ...env, service, pinned, appTx, adopt };
    };

    it('flags, for review, a signed transaction whose answer is not pinned, and signs once approved', async () => {
      const { service, appTx, pinned } = await setupApp('com.android.chrome');
      const request = appTx();
      const context = service.resolveContext(request);

      expect(pinned).toHaveBeenCalledWith(request);
      expect(context.unprotectedCallback).toBe(APP_CALLBACK);
      const { draft } = await service.prepareTransaction(request, context);
      const answer = await service.approveTransaction(request, context, { draft });

      expect(answer?.startsWith(`${APP_CALLBACK}#response=`)).toBe(true);
      expect(readResponse(answer).data.signedTx).toEqual(expect.any(String));
    });

    it('does not flag a pinned answer', async () => {
      const { service, appTx, pinned } = await setupApp('com.example.dapp');
      const request = appTx();

      pinned.mockReturnValue(true);
      const context = service.resolveContext(request);

      expect(context.unprotectedCallback).toBeUndefined();
      const { draft } = await service.prepareTransaction(request, context);

      expect(readResponse(await service.approveTransaction(request, context, { draft })).data.signedTx).toEqual(expect.any(String));
    });

    it('checks again right before signing and refuses when the pinned target stopped resolving', async () => {
      const { container, service, appTx, pinned, gno } = await setupApp('com.example.dapp');
      const sign = jest.spyOn(container.transactionService, 'sign');
      const request = appTx();

      pinned.mockReturnValue(true);
      const context = service.resolveContext(request);
      const { draft } = await service.prepareTransaction(request, context);

      // E.g. the dApp was uninstalled or updated while the user reviewed: it was never warned about.
      pinned.mockReturnValue(false);
      const error = await catchError(() => service.approveTransaction(request, context, { draft }));

      expect(isAppError(error, 'INVALID_REQUEST')).toBe(true);
      expect(sign).not.toHaveBeenCalled();
      expect(gno.state.broadcasts).toEqual([]);
      expect(service.isProcessed(request)).toBe(false);
      expect(readResponse(service.fail(request, error)).data).toBeUndefined();
    });

    it('checks the answer target once per reviewed request, so re-renders keep what the review showed', async () => {
      const { service, appTx, pinned } = await setupApp('com.example.dapp');
      const request = appTx();

      pinned.mockReturnValue(true);
      expect(service.resolveContext(request).unprotectedCallback).toBeUndefined();
      pinned.mockReturnValue(false);
      expect(service.resolveContext(request).unprotectedCallback).toBeUndefined();
      expect(pinned).toHaveBeenCalledTimes(1);

      // Another request is checked on its own.
      expect(service.resolveContext(appTx({ id: 'req-2' })).unprotectedCallback).toBe(APP_CALLBACK);
      expect(pinned).toHaveBeenCalledTimes(2);
    });

    it('flags and re-checks a sign-arbitrary answer: its signature is bound to the dApp origin', async () => {
      const { container, service, pinned, address } = await setupApp('com.android.chrome');
      const signArbitrary = jest.spyOn(container.transactionService, 'signArbitrary');
      const session = connectSession(service, `${ORIGIN}/cb`, 'com.android.chrome');
      const fromBrowser = (id: string) => service.parseRequestUrl(buildDappRequestUrl(payload({
        id,
        method: 'sign-arbitrary',
        expiresAt: Date.now() + 600_000,
        params: { signer: address, data: 'Sign in to Example', purpose: 'auth/SignIn' },
      }), session), 'com.android.chrome') as DappSignArbitraryRequest;

      const warned = fromBrowser('sign-1');
      const warnedContext = service.resolveContext(warned);

      expect(warnedContext.unprotectedCallback).toBe(`${ORIGIN}/cb`);
      expect(readResponse(await service.approveSignArbitrary(warned, warnedContext)).data.signature).toEqual(expect.anything());

      const request = fromBrowser('sign-2');

      pinned.mockReturnValue(true);
      const context = service.resolveContext(request);

      expect(context.unprotectedCallback).toBeUndefined();
      pinned.mockReturnValue(false);
      const error = await catchError(() => service.approveSignArbitrary(request, context));

      expect(isAppError(error, 'INVALID_REQUEST')).toBe(true);
      expect(signArbitrary).toHaveBeenCalledTimes(1);
      expect(service.isProcessed(request)).toBe(false);
    });

    it('still signs a warned request whose answer became pinned meanwhile', async () => {
      const { service, appTx, pinned } = await setupApp('com.example.dapp');
      const request = appTx();
      const context = service.resolveContext(request);
      const { draft } = await service.prepareTransaction(request, context);

      pinned.mockReturnValue(true);
      expect(readResponse(await service.approveTransaction(request, context, { draft })).data.signedTx).toEqual(expect.any(String));
    });

    it('still refuses another package claiming the connected app scheme', async () => {
      const { service, appTx } = await setupApp('com.example.dapp');

      expect(await codeOf(() => service.resolveContext(appTx({}, 'com.evil.app')))).toBe('NOT_CONNECTED');
      expect(await codeOf(() => service.resolveContext(appTx({ id: 'req-2' }, '')))).toBe('NOT_CONNECTED');
    });

    it('pins only https and relay answers without a platform check', async () => {
      const { container, txRequest, account, call } = await setup();
      const connecting = new DappService(
        container.networkService, container.accountService, container.transactionService, container.connectedAppService,
        undefined, Date.now, () => undefined, undefined, undefined, undefined, undefined,
        ({ callerPackage }) => ({ callerPackage }),
      );
      const appSession = connectSession(connecting, APP_CALLBACK, 'com.example.dapp');
      const service = new DappService(container.networkService, container.accountService, container.transactionService, container.connectedAppService);
      const https = txRequest({ method: 'sign-transaction', callback: 'HTTPS://dapp.example.com/cb' });
      const relay = { ...txRequest({ id: 'req-2', method: 'sign-transaction' }), deepLinkSessionId: undefined, callbackUrl: relayCallbackUrl('a'.repeat(64)), accountId: account.id };

      const app = connecting.parseRequestUrl(buildDappRequestUrl(payload({
        id: 'req-3', method: 'sign-transaction', callback: APP_CALLBACK, chainId: 'gnoland-1', expiresAt: Date.now() + 600_000, params: { messages: [call()] },
      }), appSession), 'com.example.dapp');

      expect(service.resolveContext(https).unprotectedCallback).toBeUndefined();
      expect(service.resolveContext(relay).unprotectedCallback).toBeUndefined();
      expect(service.resolveContext(app).unprotectedCallback).toBe(APP_CALLBACK);

      const context = service.resolveContext(relay);
      const { draft } = await service.prepareTransaction(relay, context);

      expect(parseRelayCallbackUrl(await service.approveTransaction(relay, context, { draft }) ?? '')?.response.data?.signedTx).toEqual(expect.any(String));
    });

    it('does not flag connect or sign-and-broadcast: their answers hold no signature', async () => {
      const { service, appTx, adopt } = await setupApp();
      const connect = service.parseRequestUrl(buildDappRequestUrl(payload({ id: 'connect-1', callback: APP_CALLBACK })));
      const connectContext = service.resolveContext(connect);

      expect(connectContext.unprotectedCallback).toBeUndefined();
      const connected = readResponse(service.approveConnect(connect, connectContext)).data;

      expect(connected).not.toHaveProperty('signedTx');
      adopt(connected.session);

      const broadcast = appTx({ id: 'tx-2', method: 'sign-and-broadcast' });
      const context = service.resolveContext(broadcast);

      expect(context.unprotectedCallback).toBeUndefined();
      const { draft } = await service.prepareTransaction(broadcast, context);
      const data = readResponse(await service.approveTransaction(broadcast, context, { draft })).data;

      expect(data).toMatchObject({ hash: 'HASH', height: '42' });
      expect(data).not.toHaveProperty('signedTx');
    });
  });

  describe('connected app metadata', () => {
    it('keeps the name and icon stored at connect time when a transaction is approved', async () => {
      const { container, service, txRequest, account, network } = await setup();
      const request = txRequest({ dapp: { name: 'Impostor', icon: 'https://evil.example/icon.png' } });
      const context = service.resolveContext(request);
      const { draft } = await service.prepareTransaction(request, context);

      await service.approveTransaction(request, context, { draft });
      expect(container.connectedAppService.find(ORIGIN, account.id, network.id)).toMatchObject({ name: 'Example' });
    });
  });
});

describe('DappService after the process stops mid-broadcast', () => {
  // Signs for real but the broadcast never settles, then relaunches over the same storage.
  const interrupted = async () => {
    const env = await setup();
    const request = env.txRequest();
    const context = env.service.resolveContext(request);
    const { draft } = await env.service.prepareTransaction(request, context);
    const broadcast = jest.spyOn(env.container.transactionService, 'broadcast').mockReturnValue(new Promise(() => undefined));

    void env.service.approveTransaction(request, context, { draft });

    for (let tick = 0; tick < 100 && broadcast.mock.calls.length === 0; tick++) {
      await new Promise(resolve => setImmediate(resolve));
    }

    const [record] = env.container.pendingBroadcastRepository.list(env.account.id, env.network.chainId);
    const relaunched = createTestContainer({ relaunch: { secureStore: env.secureStore, keyValueStore: env.keyValueStore } });
    const signAndBroadcast = jest.spyOn(relaunched.container.transactionService, 'signAndBroadcast');
    const sign = jest.spyOn(relaunched.container.transactionService, 'sign');

    expect(broadcast).toHaveBeenCalledTimes(1);
    expect(record?.hashes).toHaveLength(1);

    return {
      ...env,
      hash: record.hashes[0],
      relaunched,
      service: relaunched.container.dappService,
      noResend: () => {
        expect(signAndBroadcast).not.toHaveBeenCalled();
        expect(sign).not.toHaveBeenCalled();
        expect(relaunched.gno.state.broadcasts).toEqual([]);
      },
    };
  };

  it('answers a duplicate with the journaled hash without signing or sending again', async () => {
    const { service, txRequest, hash, network, relaunched, noResend } = await interrupted();
    const pending = { requestId: 'req-1', status: 'failure', error: { code: 'TRANSACTION_PENDING', message: 'The transaction was sent but not confirmed yet' }, data: { hash } };

    expect(service.isProcessed(txRequest())).toBe(true);
    expect(readResponse(service.answerDuplicate(txRequest()))).toEqual(pending);
    await relaunched.container.walletService.unlock(TEST_PASSWORD);
    const duplicate = txRequest();
    const error = await catchError(() => service.approveTransaction(duplicate, service.resolveContext(duplicate), { draft: { networkId: network.id, chainId: network.chainId, messages: [], fee: { gasWanted: '1', gasFee: '1ugnot' }, memo: '' } }));

    expect(readResponse(service.fail(duplicate, error))).toEqual(pending);
    await service.reconcile(txRequest());
    expect(readResponse(service.answerDuplicate(txRequest()))).toEqual(pending);
    noResend();
  });

  it.each([
    ['committed', (hash: string) => ({ status: 'success', data: { hash, committed: true } })],
    ['failed', () => ({ status: 'failure', error: { code: 'TRANSACTION_FAILED', message: 'The transaction failed on chain' } })],
  ] as const)('settles a %s tx from the chain', async (status, expected) => {
    const { service, txRequest, hash, relaunched, noResend } = await interrupted();

    relaunched.gno.state.transactions[hash] = status;
    await service.reconcile(txRequest());
    expect(readResponse(service.answerDuplicate(txRequest()))).toEqual({ requestId: 'req-1', ...expected(hash) });
    noResend();
  });
});
