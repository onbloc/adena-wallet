import { REALM_POLICY } from '../../../src/config/realm-policy';
import { classifyTransaction, DappRisk, realmNamespace, RealmPolicy } from '../../../src/domain/dapp';
import { MessageKind, MessageSummary } from '../../../src/domain/transaction';

type Message = Pick<MessageSummary, 'kind' | 'packagePath' | 'references'>;

const send: Message = { kind: MessageKind.TRANSFER };
const call = (packagePath?: string): Message => ({ kind: MessageKind.CALL, packagePath });
const run = (references: string[] = [], packagePath = 'gno.land/r/g1user/run'): Message => ({ kind: MessageKind.RUN, packagePath, references });
const addPackage = (packagePath: string, references: string[] = []): Message => ({ kind: MessageKind.ADD_PACKAGE, packagePath, references });

const policy = (overrides: Partial<{ verified: Partial<RealmPolicy['verified']>; blocked: Partial<RealmPolicy['blocked']> }> = {}): RealmPolicy => ({
  verified: { namespaces: ['gnoland', 'gnoswap'], paths: [], ...overrides.verified },
  blocked: { namespaces: [], paths: [], ...overrides.blocked },
});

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
  it('ships with gnoland and gnoswap verified and nothing blocked', () => {
    expect(REALM_POLICY).toEqual(policy());
  });

  it('verifies bank sends and calls into verified namespaces on any domain', () => {
    expect(classifyTransaction([send], policy())).toBe(DappRisk.VERIFIED);
    expect(classifyTransaction([call('gno.land/r/gnoswap/v1/router'), send], policy())).toBe(DappRisk.VERIFIED);
    expect(classifyTransaction([call('test12.testnets.gno.land/r/gnoland/blog')], policy())).toBe(DappRisk.VERIFIED);
  });

  it('verifies an exact verified path but not its siblings or children', () => {
    const exact = policy({ verified: { namespaces: [], paths: ['gno.land/r/demo/foo20'] } });

    expect(classifyTransaction([call('gno.land/r/demo/foo20')], exact)).toBe(DappRisk.VERIFIED);
    expect(classifyTransaction([call('gno.land/r/demo/foo20/v2')], exact)).toBe(DappRisk.UNVERIFIED);
    expect(classifyTransaction([call('gno.land/r/demo/bar20')], exact)).toBe(DappRisk.UNVERIFIED);
  });

  it('flags any call into an unverified realm, even beside verified ones', () => {
    expect(classifyTransaction([call('gno.land/r/demo/counter')], policy())).toBe(DappRisk.UNVERIFIED);
    expect(classifyTransaction([call('gno.land/r/gnoswap/v1/router'), call('gno.land/r/demo/counter')], policy())).toBe(DappRisk.UNVERIFIED);
    // A namespace only matches the segment right after /r/ or /p/.
    expect(classifyTransaction([call('gno.land/r/demo/gnoswap')], policy())).toBe(DappRisk.UNVERIFIED);
  });

  it('never verifies code, even under a verified namespace', () => {
    expect(classifyTransaction([run()], policy())).toBe(DappRisk.UNVERIFIED);
    expect(classifyTransaction([run(['gno.land/r/gnoswap/v1/router'])], policy())).toBe(DappRisk.UNVERIFIED);
    expect(classifyTransaction([addPackage('gno.land/r/gnoswap/v2/router')], policy())).toBe(DappRisk.UNVERIFIED);
  });

  it('treats unknown, path-less or empty requests as unverified', () => {
    expect(classifyTransaction([{}], policy())).toBe(DappRisk.UNVERIFIED);
    expect(classifyTransaction([call()], policy())).toBe(DappRisk.UNVERIFIED);
    expect(classifyTransaction([], policy())).toBe(DappRisk.UNVERIFIED);
  });

  it('flags any message touching a blocked namespace as malicious', () => {
    const blocked = policy({ blocked: { namespaces: ['evil'] } });

    expect(classifyTransaction([call('gno.land/r/evil/drain')], blocked)).toBe(DappRisk.MALICIOUS);
    expect(classifyTransaction([call('gno.land/p/evil/lib')], blocked)).toBe(DappRisk.MALICIOUS);
    expect(classifyTransaction([send, call('other.domain/r/Evil/x')], blocked)).toBe(DappRisk.MALICIOUS);
    expect(classifyTransaction([addPackage('gno.land/r/evil/new')], blocked)).toBe(DappRisk.MALICIOUS);
    // Code reaching a blocked package through its imports.
    expect(classifyTransaction([run(['gno.land/p/demo/ufmt', 'gno.land/r/evil/drain'])], blocked)).toBe(DappRisk.MALICIOUS);
    expect(classifyTransaction([addPackage('gno.land/r/me/app', ['gno.land/r/evil/drain'])], blocked)).toBe(DappRisk.MALICIOUS);
  });

  it('flags an exact blocked path as malicious, even inside a verified namespace', () => {
    const blocked = policy({ blocked: { paths: ['gno.land/r/gnoswap/v1/compromised'] } });

    expect(classifyTransaction([call('gno.land/r/gnoswap/v1/compromised')], blocked)).toBe(DappRisk.MALICIOUS);
    expect(classifyTransaction([call('gno.land/r/gnoswap/v1/router')], blocked)).toBe(DappRisk.VERIFIED);
    expect(classifyTransaction([call('test.gno.land/r/gnoswap/v1/compromised')], blocked)).toBe(DappRisk.VERIFIED);
  });

  it('lets a blocked namespace win over a verified one', () => {
    const both = policy({ blocked: { namespaces: ['gnoswap'] } });

    expect(classifyTransaction([call('gno.land/r/gnoswap/v1/router')], both)).toBe(DappRisk.MALICIOUS);
  });
});
