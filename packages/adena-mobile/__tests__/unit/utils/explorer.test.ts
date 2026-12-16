import { ChainFamily, Network } from '../../../src/domain/network';
import { accountExplorerUrl, explorerName, realmExplorerUrl, tokenExplorerUrl, transactionExplorerUrl } from '../../../src/utils/explorer';

const token = { id: 'ugnot', symbol: 'GNOT', denom: 'ugnot', decimals: 6 };

const network = (overrides: Partial<Network> = {}): Network => ({
  id: 'gno-test',
  family: ChainFamily.GNO,
  chainId: 'test 13',
  chainName: 'Gno.land',
  networkName: 'Testnet',
  addressPrefix: 'g',
  rpcUrl: 'https://rpc.example.com:443?x=1',
  nativeToken: token,
  feeToken: token,
  defaultTokenIds: ['ugnot'],
  isMainnet: false,
  isCustom: false,
  ...overrides,
});

describe('transactionExplorerUrl', () => {
  it('uses the chain id for official gno networks', () => {
    expect(transactionExplorerUrl(network({ apiUrl: 'https://api', linkUrl: 'https://scan.test' }), 'ab/c='))
      .toBe('https://scan.test/transactions/details?chainId=test%2013&txhash=ab%2Fc%3D');
  });

  it('falls back to gnoscan and the rpc url for custom gno networks', () => {
    expect(transactionExplorerUrl(network(), 'h'))
      .toBe('https://gnoscan.io/transactions/details?type=custom&rpcUrl=https%3A%2F%2Frpc.example.com%3A443%3Fx%3D1&txhash=h');
  });

  it('links cosmos networks only when an explorer is configured', () => {
    expect(transactionExplorerUrl(network({ family: ChainFamily.COSMOS, linkUrl: 'https://mintscan.io/atone' }), 'H'))
      .toBe('https://mintscan.io/atone/tx/H');
    expect(transactionExplorerUrl(network({ family: ChainFamily.COSMOS }), 'H')).toBeNull();
  });
});

describe('accountExplorerUrl', () => {
  it('builds gno account links', () => {
    expect(accountExplorerUrl(network({ apiUrl: 'https://api' }), 'g1abc')).toBe('https://gnoscan.io/account/g1abc?chainId=test%2013');
  });

  it('builds cosmos account links when configured', () => {
    expect(accountExplorerUrl(network({ family: ChainFamily.COSMOS, linkUrl: 'https://x' }), 'atone1')).toBe('https://x/address/atone1');
    expect(accountExplorerUrl(network({ family: ChainFamily.COSMOS }), 'atone1')).toBeNull();
  });
});

describe('tokenExplorerUrl', () => {
  it('only links gno tokens', () => {
    expect(tokenExplorerUrl(network({ apiUrl: 'https://api' }), 'gno.land/r/foo')).toBe('https://gnoscan.io/tokens/gno.land/r/foo?chainId=test%2013');
    expect(tokenExplorerUrl(network({ family: ChainFamily.COSMOS, linkUrl: 'https://x' }), 'uatone')).toBeNull();
  });
});

describe('realmExplorerUrl', () => {
  it('links a realm page on Gnoscan for gno networks only', () => {
    expect(realmExplorerUrl(network({ apiUrl: 'https://api' }), 'gno.land/r/demo/nft')).toBe('https://gnoscan.io/realms/details?chainId=test%2013&path=gno.land%2Fr%2Fdemo%2Fnft');
    expect(realmExplorerUrl(network({ family: ChainFamily.COSMOS, linkUrl: 'https://x' }), 'gno.land/r/demo/nft')).toBeNull();
  });
});

describe('explorerName', () => {
  it('names Gnoscan for Gno and the configured explorer for Cosmos networks', () => {
    expect(explorerName(network())).toBe('Gnoscan');
    expect(explorerName(network({ family: ChainFamily.COSMOS, linkUrl: 'https://www.mintscan.io/atomone' }))).toBe('Mintscan');
    expect(explorerName(network({ family: ChainFamily.COSMOS, linkUrl: 'https://explorer.example' }))).toBe('explorer');
    expect(explorerName(network({ family: ChainFamily.COSMOS, linkUrl: 'https://mintscan.io.evil.example' }))).toBe('explorer');
  });
});

describe('custom networks with a private rpc url', () => {
  const custom = (rpcUrl: string): Network => network({ id: `custom:test 13:${rpcUrl}`, rpcUrl, isCustom: true });
  const builders = (target: Network): (string | null)[] => [
    transactionExplorerUrl(target, 'h'),
    accountExplorerUrl(target, 'g1abc'),
    tokenExplorerUrl(target, 'gno.land/r/foo'),
    realmExplorerUrl(target, 'gno.land/r/demo/nft'),
  ];

  it.each([
    ['userinfo', 'https://user:p4ss@rpc.example.com', 'p4ss'],
    ['a bare username', 'https://apikey0123@rpc.example.com', 'apikey0123'],
    ['a query token', 'https://rpc.example.com/rpc?apikey=s3cret', 's3cret'],
    ['a fragment', 'https://rpc.example.com#token=s3cret', 's3cret'],
    ['a hex key in the path', 'https://rpc.example.com/v1/0123456789abcdef0123456789abcdef', '0123456789abcdef'],
    ['a uuid in the path', 'https://rpc.example.com/3f2c9a8e-4b1d-4e6f-9a2b-7c8d9e0f1a2b', '3f2c9a8e'],
    ['a long letters-only key in the path', 'https://rpc.example.com/AbCdEfGhIjKlMnOpQrStUvWxYz', 'AbCdEfGhIjKlMnOp'],
    ['a short mixed key in the path', 'https://rpc.example.com/gno/k3yAbC9xYz12QwEr', 'k3yAbC9xYz12QwEr'],
    ['a percent-encoded path', 'https://rpc.example.com/key%3Ds3cret', 's3cret'],
    ['a matrix parameter', 'https://rpc.example.com/rpc;token=s3cret', 's3cret'],
    ['a path with an equals sign', 'https://rpc.example.com/token=s3cret', 's3cret'],
  ])('omits the explorer link for an rpc url with %s', (_label, rpcUrl, secret) => {
    const links = builders(custom(rpcUrl));

    expect(links).toEqual([null, null, null, null]);
    links.forEach(link => expect(link ?? '').not.toContain(encodeURIComponent(secret)));
  });

  it.each([
    ['a bare host', 'https://rpc.example.com'],
    ['a host and port', 'https://rpc.example.com:443'],
    ['a short path', 'https://rpc.example.com/gno/rpc'],
    ['a versioned path', 'https://gno.example.com/v1/testnet5-rpc'],
    ['a local node', 'http://localhost:26657'],
    ['an IPv6 node', 'http://[::1]:26657'],
  ])('keeps the rpc url for a shareable custom rpc with %s', (_label, rpcUrl) => {
    expect(transactionExplorerUrl(custom(rpcUrl), 'h'))
      .toBe(`https://gnoscan.io/transactions/details?type=custom&rpcUrl=${encodeURIComponent(rpcUrl)}&txhash=h`);
    expect(accountExplorerUrl(custom(rpcUrl), 'g1abc'))
      .toBe(`https://gnoscan.io/account/g1abc?type=custom&rpcUrl=${encodeURIComponent(rpcUrl)}`);
  });

  it('keeps built-in network links unchanged whatever their rpc url looks like', () => {
    const builtIn = network({ rpcUrl: 'https://dev.rpc.example.com/0123456789abcdef0123456789abcdef', linkUrl: 'https://gnoscan.io' });

    expect(transactionExplorerUrl(builtIn, 'h'))
      .toBe(`https://gnoscan.io/transactions/details?type=custom&rpcUrl=${encodeURIComponent(builtIn.rpcUrl)}&txhash=h`);
  });

  it('leaves custom cosmos networks without an explorer', () => {
    expect(transactionExplorerUrl({ ...custom('https://lcd.example.com?key=s3cret'), family: ChainFamily.COSMOS }, 'H')).toBeNull();
  });
});
