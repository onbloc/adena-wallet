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

  it('falls back to gnoscan and the rpc url for built-in gno networks without an api', () => {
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

describe('custom networks', () => {
  const custom = (rpcUrl: string, overrides: Partial<Network> = {}): Network =>
    network({ id: `custom:test 13:${rpcUrl}`, rpcUrl, isCustom: true, ...overrides });
  const builders = (target: Network): (string | null)[] => [
    transactionExplorerUrl(target, 'h'),
    accountExplorerUrl(target, 'g1abc'),
    tokenExplorerUrl(target, 'gno.land/r/foo'),
    realmExplorerUrl(target, 'gno.land/r/demo/nft'),
  ];

  it.each([
    ['a bare host', 'https://rpc.example.com'],
    ['a host and port', 'https://rpc.example.com:443'],
    ['a short path key', 'https://rpc.example.com/v1/key_8f3a9c'],
    ['a letters-only path key', 'https://rpc.example.com/rpc/abcdefghijklmnop'],
    ['userinfo', 'https://user:p4ss@rpc.example.com'],
    ['a query token', 'https://rpc.example.com/rpc?apikey=s3cret'],
    ['a fragment', 'https://rpc.example.com#token=s3cret'],
    ['a local node', 'http://localhost:26657'],
  ])('never puts the rpc url with %s into an external link', (_label, rpcUrl) => {
    expect(builders(custom(rpcUrl))).toEqual([null, null, null, null]);
  });

  it('omits the link even when the custom network carries an explorer url', () => {
    const rpcUrl = 'https://rpc.example.com/rpc/abcdefghijklmnop';

    expect(builders(custom(rpcUrl, { linkUrl: 'https://scan.example.com' }))).toEqual([null, null, null, null]);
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
