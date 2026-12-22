import { GnoJSONRPCProvider } from '@gnolang/gno-js-client';

import { isAppError } from '../../../src/core/errors';
import { buildDappRequestUrl } from '../../../src/deeplink/dapp-protocol';
import { ChainFamily, Network } from '../../../src/domain/network';
import { SignedTransaction } from '../../../src/domain/transaction';
import { CosmosLcdClient } from '../../../src/infrastructure/http/cosmos-lcd.client';
import { createCosmosModule } from '../../../src/repositories/chain/cosmos/cosmos-module';
import { createGnoModule } from '../../../src/repositories/chain/gno/gno-module';
import { createCachedGnoProviderFactory, createNoRedirectGnoProviderFactory } from '../../../src/repositories/chain/gno/gno-provider';
import { StorageNetworkRepository } from '../../../src/repositories/network.repository';
import { BUILT_IN_NETWORKS, DEFAULT_NETWORK_ID } from '../../../src/resources';
import { NetworkService } from '../../../src/services/network.service';
import { MemoryKeyValueStore } from '../../../src/storage/memory-key-value-store';
import { FakeHttpClient } from '../../helpers/fake-http';
import { catchError, createFakeRegistry } from '../../helpers/service-fakes';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

const MESSAGE = 'RPC URL must use https';
const globals = globalThis as { __DEV__?: boolean };
const originalDev = globals.__DEV__;

const setup = () => {
  const { registry, modules } = createFakeRegistry();
  const repository = new StorageNetworkRepository(new MemoryKeyValueStore());

  return { service: new NetworkService(repository, registry), repository, modules };
};

const input = (rpcUrl: string) => ({ networkName: 'Node', rpcUrl, chainId: 'fake-chain' });

// Saves an http network the way an earlier build, which accepted it, would have.
const storeHttpNetwork = async (context: ReturnType<typeof setup>, rpcUrl = 'http://192.168.0.2:26657') => {
  globals.__DEV__ = true;
  const network = await context.service.addCustomNetwork(input(rpcUrl));

  globals.__DEV__ = false;
  return network;
};

const createChain = (family: ChainFamily, http: FakeHttpClient) => (family === ChainFamily.GNO
  ? createGnoModule({ providerFactory: createCachedGnoProviderFactory(), http }).chain
  : createCosmosModule({ http }).chain);

beforeEach(() => {
  globals.__DEV__ = false;
});

afterEach(() => {
  globals.__DEV__ = originalDev;
  jest.restoreAllMocks();
});

describe('adding a custom network', () => {
  it.each([
    'http://localhost:26657', 'http://127.0.0.1:26657', 'http://192.168.1.20', 'http://gnodev.local', 'http://[::1]:26657',
    'HTTP://10.0.2.2', '  http://devbox  ', 'http://node.example.com',
  ])('rejects %p in a release build', async (rpcUrl) => {
    const { service, modules } = setup();
    const error = await catchError(() => service.addCustomNetwork(input(rpcUrl)));

    expect(error).toMatchObject({ code: 'INVALID_REQUEST', message: MESSAGE });
    expect(modules.gno.chain.getChainId).not.toHaveBeenCalled();
    expect(service.getNetworks()).toHaveLength(BUILT_IN_NETWORKS.length);
  });

  it.each(['node.example', 'ws://node', ''])('asks for https only when %p has no web scheme', async (rpcUrl) => {
    const error = await catchError(() => setup().service.addCustomNetwork(input(rpcUrl)));

    expect(error).toMatchObject({ code: 'INVALID_REQUEST', message: 'URL must start with https://' });
  });

  it('accepts https in a release build', async () => {
    await expect(setup().service.addCustomNetwork(input('https://192.168.1.20'))).resolves.toMatchObject({ rpcUrl: 'https://192.168.1.20' });
  });

  it.each(['http://localhost:26657', 'https://node.example'])('accepts %p in a debug build', async (rpcUrl) => {
    globals.__DEV__ = true;
    await expect(setup().service.addCustomNetwork(input(rpcUrl))).resolves.toMatchObject({ rpcUrl });
  });
});

describe('a stored http network in a release build', () => {
  it('stays listed and removable but cannot be selected', async () => {
    const context = setup();
    const network = await storeHttpNetwork(context);
    const { service } = context;

    expect(service.getNetworks()).toContainEqual(network);
    expect(isAppError(await catchError(() => service.selectNetwork(network.id)))).toBe(true);
    expect(service.getCurrentNetwork().id).toBe(DEFAULT_NETWORK_ID);

    service.removeCustomNetwork(network.id);
    expect(service.getNetworks()).not.toContainEqual(network);
  });

  it('is not switched away from silently when it was already selected', async () => {
    const context = setup();
    const network = await storeHttpNetwork(context);

    context.repository.setCurrentNetworkId(network.id);
    expect(context.service.getCurrentNetwork().id).toBe(network.id);
  });

  it('gives way to an https network with the same chain id', async () => {
    const context = setup();
    const insecure = await storeHttpNetwork(context);

    expect(context.service.findByChainId('fake-chain')?.id).toBe(insecure.id);
    const secure = await context.service.addCustomNetwork(input('https://node.example'));

    expect(context.service.findByChainId('fake-chain')?.id).toBe(secure.id);
  });

  it.each([
    ['named by the request', { chainId: 'local-dev' }],
    ['selected in the app', {}],
  ])('refuses a dApp request on the network %s without blaming the request', async (_label, named) => {
    const env = createTestContainer();
    const { walletService, networkService, dappService } = env.container;

    await walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
    globals.__DEV__ = true;
    env.gno.state.chainId = 'local-dev';
    const local = await networkService.addCustomNetwork({ networkName: 'Local', rpcUrl: 'http://localhost:26657', chainId: 'local-dev' });

    networkService.selectNetwork(local.id);
    globals.__DEV__ = false;
    const request = dappService.parseRequestUrl(buildDappRequestUrl({
      version: 2, id: 'req-1', method: 'connect', ...named, callback: 'https://dapp.example.com/cb', dapp: { name: 'Example' },
    }));

    expect(await catchError(() => dappService.resolveContext(request))).toMatchObject({
      code: 'UNSUPPORTED_NETWORK',
      message: 'The selected network can\'t be used. Choose another network in Adena.',
    });
  });

  it('offers a usable network of the chain a dApp request names', async () => {
    const env = createTestContainer();
    const { walletService, networkService, dappService } = env.container;

    await walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
    globals.__DEV__ = true;
    env.gno.state.chainId = 'local-dev';
    const local = await networkService.addCustomNetwork({ networkName: 'Local', rpcUrl: 'http://localhost:26657', chainId: 'local-dev' });
    const secure = await networkService.addCustomNetwork({ networkName: 'Secure', rpcUrl: 'https://node.example.com', chainId: 'local-dev' });

    networkService.selectNetwork(local.id);
    globals.__DEV__ = false;
    const request = dappService.parseRequestUrl(buildDappRequestUrl({
      version: 2, id: 'req-1', method: 'connect', chainId: 'local-dev', callback: 'https://dapp.example.com/cb', dapp: { name: 'Example' },
    }));

    expect(dappService.resolveContext(request)).toMatchObject({ network: { id: secure.id }, requiresNetworkSwitch: true });
  });
});

describe('transports in a release build', () => {
  it('does not create a Gno provider for http', async () => {
    const create = jest.spyOn(GnoJSONRPCProvider, 'create');
    const post = jest.fn();

    await expect(createCachedGnoProviderFactory()('http://192.168.0.2')).rejects.toThrow(MESSAGE);
    await expect(createNoRedirectGnoProviderFactory(post)('http://192.168.0.2')).rejects.toThrow(MESSAGE);
    expect(create).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it.each([ChainFamily.GNO, ChainFamily.COSMOS])('keeps the message through the %s repository and reports nothing as sent', async (family) => {
    const env = createTestContainer();
    const network: Network = { ...BUILT_IN_NETWORKS.find(item => item.family === family)!, rpcUrl: 'http://192.168.0.2', restUrl: 'http://192.168.0.2' };
    const chain = createChain(family, env.http);
    const signed = { encoded: 'AAAA' } as SignedTransaction;

    for (const run of [
      () => chain.getNativeBalance('g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5', network),
      () => chain.broadcastTransaction(signed, network),
    ]) {
      expect(await catchError(run)).toMatchObject({ code: 'INVALID_REQUEST', message: MESSAGE });
    }
  });

  it('does not send any Cosmos request over http', async () => {
    const http = new FakeHttpClient();
    const request = jest.spyOn(http, 'request');
    const client = new CosmosLcdClient(http);
    const url = 'http://192.168.0.2';

    for (const run of [
      () => client.getNodeChainId(url), () => client.getBalances(url, 'a'), () => client.getAccount(url, 'a'),
      () => client.getMinGasPrices(url), () => client.simulate(url, ''), () => client.broadcastSync(url, ''), () => client.getTx(url, 'h'),
    ]) {
      await expect(run()).rejects.toThrow(MESSAGE);
    }

    expect(request).not.toHaveBeenCalled();
  });
});
