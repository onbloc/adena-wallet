import { JSONRPCProvider, Wallet as TM2Wallet } from '@gnolang/tm2-js-client';

import { GnoWalletProvider } from '../../../providers';
import { GNO_ADDRESS_PREFIX } from '../../constants/chains.constant';
import { NetworkInfo } from '../../types';

// Mock JSONRPCProvider to test without a real network connection. Since
// tm2-js-client 3.x the constructor is protected and instances are built
// through the async `create` factory.
vi.mock('@gnolang/tm2-js-client', async importOriginal => ({
  ...(await importOriginal<typeof import('@gnolang/tm2-js-client')>()),
  JSONRPCProvider: { create: vi.fn() },
}));

describe('GnoWalletProvider.connectProvider', () => {
  let provider: GnoWalletProvider;
  let mockWallet: TM2Wallet;

  const TEST_RPC_URL = 'https://testnet.gno.land';

  const mockNetwork: NetworkInfo = {
    chainId: 'test-chain-1',
    networkName: 'Test Network 1',
    rpcUrl: TEST_RPC_URL,
    addressPrefix: GNO_ADDRESS_PREFIX,
    indexerUrl: null,
  };

  beforeEach(() => {
    vi.clearAllMocks();

    mockWallet = {
      connect: vi.fn(),
    } as unknown as TM2Wallet;

    provider = new GnoWalletProvider(mockWallet, [mockNetwork]);
    provider['currentChainId'] = mockNetwork.chainId;
  });

  // Test the normal Provider connection case
  it('should connect provider with correct rpcUrl', async () => {
    const result = await provider['connectProvider']();

    expect(JSONRPCProvider.create).toHaveBeenCalledWith(TEST_RPC_URL);
    expect(mockWallet.connect).toHaveBeenCalled();
    expect(result).toBe(true);
  });

  // Test the exception case where the wallet is not set up
  it('should return false when wallet is not set', async () => {
    provider['wallet'] = null;
    const result = await provider['connectProvider']();

    expect(JSONRPCProvider.create).not.toHaveBeenCalled();
    expect(result).toBe(false);
  });
});
