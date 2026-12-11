import { StorageMigration030 } from './storage-migration-v030';

type InputData = Parameters<StorageMigration030['up']>[0]['data'];

const BASE_DATA: InputData = {
  NETWORKS: [],
  CURRENT_CHAIN_ID: 'onyx-1',
  CURRENT_NETWORK_ID: 'onyx-1',
  SERIALIZED: 'serialized-blob',
  ENCRYPTED_STORED_PASSWORD: 'encrypted-pw',
  CURRENT_ACCOUNT_ID: 'acc-1',
  ACCOUNT_NAMES: { 'acc-1': 'Main' },
  ESTABLISH_SITES: {},
  ADDRESS_BOOK: 'encrypted-address-book',
  ACCOUNT_TOKEN_METAINFOS: {},
  QUESTIONNAIRE_EXPIRED_DATE: null,
  WALLET_CREATION_GUIDE_CONFIRM_DATE: null,
  ADD_ACCOUNT_GUIDE_CONFIRM_DATE: null,
  ACCOUNT_GRC721_COLLECTIONS: {},
  ACCOUNT_GRC721_PINNED_PACKAGES: {},
  KDF_SALT: 'abc123',
  SESSIONS: {},
};

function makeInput(overrides: Partial<InputData> = {}) {
  return { version: 29 as const, data: { ...BASE_DATA, ...overrides } };
}

function network(id: string, rpcUrl: string) {
  return {
    id,
    default: true,
    main: false,
    chainId: id,
    chainName: 'Gno.land',
    networkId: id,
    networkName: id,
    addressPrefix: 'g',
    rpcUrl,
    indexerUrl: '',
    gnoUrl: '',
    apiUrl: '',
    linkUrl: '',
  };
}

describe('StorageMigration030', () => {
  const migration = new StorageMigration030();

  it('repoints onyx-1 from the old bundled RPC', async () => {
    const result = await migration.up(
      makeInput({ NETWORKS: [network('onyx-1', 'https://rpc.onyx.testnets.gno.land:443')] }),
    );

    expect(result.version).toBe(30);
    expect(result.data.NETWORKS[0].rpcUrl).toBe('https://onyx.rpc.onbloc.xyz');
  });

  it('keeps a user-edited onyx-1 RPC and other networks', async () => {
    const networks = [
      network('onyx-1', 'http://127.0.0.1:26657'),
      network('gnoland-1', 'https://rpc.onyx.testnets.gno.land:443'),
    ];

    const result = await migration.up(makeInput({ NETWORKS: networks }));

    expect(result.data.NETWORKS).toEqual(networks);
  });

  it('keeps the rest of the storage data', async () => {
    const result = await migration.up(makeInput());

    expect({ ...result.data, NETWORKS: [] }).toEqual(BASE_DATA);
  });

  it('throws when the data does not match V029', async () => {
    const { SESSIONS: _sessions, ...data } = BASE_DATA;

    await expect(
      migration.up({ version: 29, data: data as InputData }),
    ).rejects.toThrow('Storage Data does not match version V029');
  });
});
