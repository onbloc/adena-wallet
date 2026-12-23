import { REALM_POLICY } from '../../../src/config/realm-policy';
import { classifyTransaction, DappRisk, realmNamespace, RealmPolicy } from '../../../src/domain/dapp';
import { MessageKind, MessageSummary } from '../../../src/domain/transaction';
import { BUILT_IN_NETWORKS } from '../../../src/resources';

type Message = Pick<MessageSummary, 'kind' | 'packagePath' | 'references'>;

const send: Message = { kind: MessageKind.TRANSFER };
const call = (packagePath?: string): Message => ({ kind: MessageKind.CALL, packagePath });
const run = (references: string[] = [], packagePath = 'gno.land/r/g1user/run'): Message => ({ kind: MessageKind.RUN, packagePath, references });
const addPackage = (packagePath: string, references: string[] = []): Message => ({ kind: MessageKind.ADD_PACKAGE, packagePath, references });

const policy = (overrides: Partial<{ verified: Partial<RealmPolicy['verified']>; blocked: Partial<RealmPolicy['blocked']> }> = {}): RealmPolicy => ({
  verified: { namespaces: ['gnoland', 'gnoswap'], paths: [], ...overrides.verified },
  blocked: { namespaces: [], paths: [], ...overrides.blocked },
  networkIds: ['gnoland-1', 'onyx-1', 'gnoswap'],
});

const mainnet = { id: 'gnoland-1', isCustom: false };
const custom = { id: 'custom-dev', isCustom: true };

describe('realmNamespace', () => {
  it.each([
    ['gno.land/r/gnoswap/v1/router', 'gnoswap'],
    ['gno.land/p/demo/avl', 'demo'],
    ['test12.testnets.gno.land/r/gnoland/blog', 'gnoland'],
    ['gno.land/r/GnoSwap/v1/pool', 'gnoswap'],
    ['  gno.land/r/gnoswap  ', 'gnoswap'],
  ])('reads %s as %s', (path, namespace) => {
    expect(realmNamespace(path)).toBe(namespace);
  });

  it.each(['', 'gno.land', 'gno.land/r', 'gno.land/r/', 'r/gnoswap/v1', 'gno.land/x/gnoswap', 'gnoswap'])('has no namespace for %j', (path) => {
    expect(realmNamespace(path)).toBeUndefined();
  });
});

describe('classifyTransaction', () => {
  it('ships with gnoland and gnoswap verified on the bundled Gno networks only, and nothing blocked', () => {
    expect(REALM_POLICY).toEqual(policy());
    expect(REALM_POLICY.networkIds).toEqual(BUILT_IN_NETWORKS.filter(network => network.family === 'gno').map(network => network.id));
  });

  it('verifies calls into verified namespaces on any domain', () => {
    expect(classifyTransaction([call('gno.land/r/gnoswap/v1/router')], policy(), mainnet)).toBe(DappRisk.VERIFIED);
    expect(classifyTransaction([call('test12.testnets.gno.land/r/gnoland/blog')], policy(), mainnet)).toBe(DappRisk.VERIFIED);
  });

  it.each(['Transfer', 'TransferFrom', 'Approve', 'SetApprovalForAll', 'SafeTransferFrom'])('never verifies %s, even on a verified realm', (functionName) => {
    const router = call('gno.land/r/gnoswap/v1/router');

    expect(classifyTransaction([{ ...router, functionName }], policy(), mainnet)).toBe(DappRisk.UNVERIFIED);
    expect(classifyTransaction([router, { ...router, functionName }], policy(), mainnet)).toBe(DappRisk.UNVERIFIED);
    expect(classifyTransaction([{ ...router, functionName: 'Swap' }], policy(), mainnet)).toBe(DappRisk.VERIFIED);
  });

  it('never verifies plain sends, alone or beside verified calls', () => {
    expect(classifyTransaction([send], policy(), mainnet)).toBe(DappRisk.UNVERIFIED);
    expect(classifyTransaction([send, send], policy(), mainnet)).toBe(DappRisk.UNVERIFIED);
    expect(classifyTransaction([call('gno.land/r/gnoswap/v1/router'), send], policy(), mainnet)).toBe(DappRisk.UNVERIFIED);
  });

  it('trusts verified names only on the policy\'s networks, never on custom ones', () => {
    const router = [call('gno.land/r/gnoswap/v1/router')];
    const exact = policy({ verified: { namespaces: [], paths: ['gno.land/r/demo/foo20'] } });

    expect(classifyTransaction(router, policy(), { id: 'gnoswap', isCustom: false })).toBe(DappRisk.VERIFIED);
    expect(classifyTransaction(router, policy(), custom)).toBe(DappRisk.UNVERIFIED);
    expect(classifyTransaction([call('gno.land/r/demo/foo20')], exact, custom)).toBe(DappRisk.UNVERIFIED);
    // A custom network reusing a bundled id is still custom.
    expect(classifyTransaction(router, policy(), { id: 'gnoland-1', isCustom: true })).toBe(DappRisk.UNVERIFIED);
    expect(classifyTransaction(router, policy(), { id: 'atomone-1', isCustom: false })).toBe(DappRisk.UNVERIFIED);
  });

  it('still flags blocked packages on custom networks', () => {
    expect(classifyTransaction([call('gno.land/r/evil/drain')], policy({ blocked: { namespaces: ['evil'] } }), custom)).toBe(DappRisk.MALICIOUS);
  });

  it('verifies an exact verified path but not its siblings or children', () => {
    const exact = policy({ verified: { namespaces: [], paths: ['gno.land/r/demo/foo20'] } });

    expect(classifyTransaction([call('gno.land/r/demo/foo20')], exact, mainnet)).toBe(DappRisk.VERIFIED);
    expect(classifyTransaction([call('gno.land/r/demo/foo20/v2')], exact, mainnet)).toBe(DappRisk.UNVERIFIED);
    expect(classifyTransaction([call('gno.land/r/demo/bar20')], exact, mainnet)).toBe(DappRisk.UNVERIFIED);
  });

  it('flags any call into an unverified realm, even beside verified ones', () => {
    expect(classifyTransaction([call('gno.land/r/demo/counter')], policy(), mainnet)).toBe(DappRisk.UNVERIFIED);
    expect(classifyTransaction([call('gno.land/r/gnoswap/v1/router'), call('gno.land/r/demo/counter')], policy(), mainnet)).toBe(DappRisk.UNVERIFIED);
    // A namespace only matches the segment right after /r/ or /p/.
    expect(classifyTransaction([call('gno.land/r/demo/gnoswap')], policy(), mainnet)).toBe(DappRisk.UNVERIFIED);
  });

  it('never verifies code, even under a verified namespace', () => {
    expect(classifyTransaction([run()], policy(), mainnet)).toBe(DappRisk.UNVERIFIED);
    expect(classifyTransaction([run(['gno.land/r/gnoswap/v1/router'])], policy(), mainnet)).toBe(DappRisk.UNVERIFIED);
    expect(classifyTransaction([addPackage('gno.land/r/gnoswap/v2/router')], policy(), mainnet)).toBe(DappRisk.UNVERIFIED);
  });

  it('treats unknown, path-less or empty requests as unverified', () => {
    expect(classifyTransaction([{}], policy(), mainnet)).toBe(DappRisk.UNVERIFIED);
    expect(classifyTransaction([call()], policy(), mainnet)).toBe(DappRisk.UNVERIFIED);
    expect(classifyTransaction([], policy(), mainnet)).toBe(DappRisk.UNVERIFIED);
  });

  it('flags any message touching a blocked namespace as malicious', () => {
    const blocked = policy({ blocked: { namespaces: ['evil'] } });

    expect(classifyTransaction([call('gno.land/r/evil/drain')], blocked, mainnet)).toBe(DappRisk.MALICIOUS);
    expect(classifyTransaction([call('gno.land/p/evil/lib')], blocked, mainnet)).toBe(DappRisk.MALICIOUS);
    expect(classifyTransaction([send, call('other.domain/r/Evil/x')], blocked, mainnet)).toBe(DappRisk.MALICIOUS);
    expect(classifyTransaction([addPackage('gno.land/r/evil/new')], blocked, mainnet)).toBe(DappRisk.MALICIOUS);
    // Code reaching a blocked package through its imports.
    expect(classifyTransaction([run(['gno.land/p/demo/ufmt', 'gno.land/r/evil/drain'])], blocked, mainnet)).toBe(DappRisk.MALICIOUS);
    expect(classifyTransaction([addPackage('gno.land/r/me/app', ['gno.land/r/evil/drain'])], blocked, mainnet)).toBe(DappRisk.MALICIOUS);
  });

  it('flags an exact blocked path as malicious, even inside a verified namespace', () => {
    const blocked = policy({ blocked: { paths: ['gno.land/r/gnoswap/v1/compromised'] } });

    expect(classifyTransaction([call('gno.land/r/gnoswap/v1/compromised')], blocked, mainnet)).toBe(DappRisk.MALICIOUS);
    expect(classifyTransaction([call('gno.land/r/gnoswap/v1/router')], blocked, mainnet)).toBe(DappRisk.VERIFIED);
    expect(classifyTransaction([call('test.gno.land/r/gnoswap/v1/compromised')], blocked, mainnet)).toBe(DappRisk.VERIFIED);
  });

  it('lets a blocked namespace win over a verified one', () => {
    const both = policy({ blocked: { namespaces: ['gnoswap'] } });

    expect(classifyTransaction([call('gno.land/r/gnoswap/v1/router')], both, mainnet)).toBe(DappRisk.MALICIOUS);
  });
});
