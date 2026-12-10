/**
 * Runs the real `@web3auth/no-modal` chain initialization steps against the
 * instance built by `GnoSocialWalletProvider`.
 */
import { GnoSocialWalletProvider } from '../../../providers';
import { SocialGoogleConfigure } from '../../types';

const GNO_CHAIN_ID = 'gnoland-1';

const config: SocialGoogleConfigure = {
  chainId: GNO_CHAIN_ID,
  name: 'Gno.land',
  rpcTarget: 'https://rpc.gno.land',
  network: 'sapphire_mainnet' as SocialGoogleConfigure['network'],
  clientId: 'test-client-id',
  authClientId: 'test-auth-client-id',
  googleClientId: 'test-google-client-id',
  verifier: 'gno-google',
};

const EVM_DASHBOARD_CHAIN = {
  chainNamespace: 'eip155',
  chainId: '0x1',
  rpcTarget: 'https://rpc.ankr.com/eth',
  displayName: 'Ethereum',
  ticker: 'ETH',
  tickerName: 'Ethereum',
  logo: '',
  blockExplorerUrl: '',
};

type ChainInitSteps = {
  coreOptions: { chains?: { chainId: string }[]; defaultChainId?: string };
  currentChainId: string | null;
  initChainsConfig(projectConfig: unknown): void;
  initCachedConnectorAndChainId(): Promise<void>;
};

async function runChainInitSteps(projectConfig: unknown): Promise<ChainInitSteps> {
  const provider = await GnoSocialWalletProvider.createGoogle(config);
  const web3auth = provider['createWeb3Auth']() as unknown as ChainInitSteps;

  // Same order as `Web3AuthNoModal.init()`.
  web3auth.initChainsConfig(projectConfig);
  await web3auth.initCachedConnectorAndChainId();
  return web3auth;
}

describe('GnoSocialWalletProvider web3auth chain initialization', () => {
  it('does not pass a defaultChainId for the non-hex Gno chain ID', async () => {
    const web3auth = await runChainInitSteps({ chains: [] });

    expect(web3auth.coreOptions.defaultChainId).toBeUndefined();
    expect(web3auth.coreOptions.chains?.map(chain => chain.chainId)).toEqual([GNO_CHAIN_ID]);
    expect(web3auth.currentChainId).toBe(GNO_CHAIN_ID);
  });

  it('keeps the Gno chain as the only chain when the dashboard configures other chains', async () => {
    const web3auth = await runChainInitSteps({ chains: [EVM_DASHBOARD_CHAIN] });

    expect(web3auth.coreOptions.chains?.map(chain => chain.chainId)).toEqual([GNO_CHAIN_ID]);
    expect(web3auth.currentChainId).toBe(GNO_CHAIN_ID);
  });

  it('rejects a non-hex defaultChainId upstream (regression guard)', async () => {
    const provider = await GnoSocialWalletProvider.createGoogle(config);
    const web3auth = provider['createWeb3Auth']() as unknown as ChainInitSteps;
    web3auth.coreOptions.defaultChainId = GNO_CHAIN_ID;

    web3auth.initChainsConfig({ chains: [] });
    await expect(web3auth.initCachedConnectorAndChainId()).rejects.toThrow(
      'Please provide a valid defaultChainId in constructor',
    );
  });
});
