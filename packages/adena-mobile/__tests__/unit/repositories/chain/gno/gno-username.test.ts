import { TM2Error } from '@gnolang/tm2-js-client';

import { buildResolveUsernameExpression, GNO_USERS_REALM, GnoChainRepository } from '../../../../../src/repositories/chain/gno/gno-chain.repository';
import { BUILT_IN_NETWORKS } from '../../../../../src/resources';
import { createFakeGnoProvider } from '../../../../helpers/fake-gno-provider';

const network = BUILT_IN_NETWORKS[0];
const ADDRESS = 'g1manfred47kzduec920z88wfr64ylksmdcedlf5';

const setup = (evaluate: (pkgPath: string, expression: string) => string) => {
  const fake = createFakeGnoProvider({ evaluate });

  return new GnoChainRepository(fake.factory);
};

describe('GnoChainRepository.resolveUsername', () => {
  it('reads the address of an active user from r/sys/users', async () => {
    const calls: string[][] = [];
    const repository = setup((pkgPath, expression) => {
      calls.push([pkgPath, expression]);
      return `("${ADDRESS}" string)`;
    });

    await expect(repository.resolveUsername('moul', network)).resolves.toBe(ADDRESS);
    expect(calls).toEqual([[GNO_USERS_REALM, buildResolveUsernameExpression('moul')]]);
  });

  it('quotes the name as a Gno literal', () => {
    expect(buildResolveUsernameExpression('a"b')).toContain('ResolveName("a\\"b")');
  });

  it('returns null for an unknown or deleted user and for unexpected output', async () => {
    await expect(setup(() => '("" string)').resolveUsername('nobody', network)).resolves.toBeNull();
    await expect(setup(() => '(nil *gno.land/r/sys/users.UserData)').resolveUsername('nobody', network)).resolves.toBeNull();
    await expect(setup(() => '("not-an-address" string)').resolveUsername('nobody', network)).resolves.toBeNull();
  });

  it('treats a chain error (no such realm) as not found and a transport error as a network error', async () => {
    await expect(setup(() => {
      throw new TM2Error('package not found');
    }).resolveUsername('moul', network)).resolves.toBeNull();
    await expect(setup(() => {
      throw new TypeError('Network request failed');
    }).resolveUsername('moul', network)).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  });
});
