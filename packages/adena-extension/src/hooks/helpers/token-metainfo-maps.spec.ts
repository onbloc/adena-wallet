import { GRC20TokenModel, NativeTokenModel, TokenModel } from '@types';

import {
  buildAccountTokenLogoMap,
  buildTokenLogoMap,
  buildTokenMetaMap,
  fallbackDenomOf,
  mergeResourceAndRegistryTokens,
  mergeTokenMetaMaps,
  resolveTokenAmount,
  resolveTransactionTokenImage,
  tokenResolutionRevision,
} from './token-metainfo-maps';

const NETWORK_ID = 'gnoland-1';

function grc20(
  pkgPath: string,
  symbol: string,
  overrides: Partial<GRC20TokenModel> = {},
): GRC20TokenModel {
  return {
    main: false,
    display: true,
    tokenId: `${pkgPath}.${symbol}`,
    networkId: NETWORK_ID,
    type: 'grc20',
    pkgPath,
    name: symbol,
    symbol,
    decimals: 6,
    image: '',
    ...overrides,
  };
}

const gnot: NativeTokenModel = {
  main: true,
  display: true,
  tokenId: 'GNOT',
  networkId: NETWORK_ID,
  type: 'gno-native',
  name: 'Gno.land',
  symbol: 'GNOT',
  denom: 'ugnot',
  decimals: 6,
  image: 'https://resource.example/ugnot.svg',
};

const atone: TokenModel = {
  main: false,
  display: true,
  tokenId: 'atomone-1:uatone',
  networkId: 'atomone-1',
  type: 'cosmos-native',
  name: 'AtomOne',
  symbol: 'ATONE',
  decimals: 6,
  image: 'atomone.example',
};

const GNS = grc20('gno.land/r/gnoswap/gns', 'GNS', { image: 'https://resource.example/gns.svg' });
const SMLT = grc20('gno.land/r/nym-smelt001/demo_grc20', 'SMLT', {
  image: 'https://api.example/smlt.svg',
  decimals: 4,
});

describe('token metainfo maps', () => {
  it('lets the resource metadata win over the account`s for the same token', () => {
    const resourceGns = { ...GNS, symbol: 'GNS', decimals: 6 };
    const accountGns = { ...GNS, symbol: 'stale', decimals: 0 };

    const merged = mergeTokenMetaMaps(
      buildTokenMetaMap([resourceGns]),
      buildTokenMetaMap([accountGns]),
    );

    expect(merged[GNS.tokenId]).toBe(resourceGns);
    expect(merged[GNS.pkgPath]).toBe(resourceGns);
  });

  it('fills in an account token the resource and the registry do not list', () => {
    const merged = mergeTokenMetaMaps(buildTokenMetaMap([gnot, GNS]), buildTokenMetaMap([SMLT]));

    expect(merged[SMLT.tokenId]).toBe(SMLT);
    expect(merged[SMLT.pkgPath]).toBe(SMLT);
    expect(merged.ugnot).toBe(gnot);
  });

  // getTokenAmount is also called with a balance's symbol as the denom; a symbol
  // key would make it shift the already-shifted balance a second time.
  it('never keys metadata by symbol', () => {
    const map = buildTokenMetaMap([gnot, GNS, SMLT, atone]);

    expect(Object.keys(map).sort()).toEqual(
      [
        'ugnot',
        GNS.tokenId,
        GNS.pkgPath,
        SMLT.tokenId,
        SMLT.pkgPath,
      ].sort(),
    );
  });

  it('leaves out a token whose decimals are unknown instead of failing on it', () => {
    const broken = { ...SMLT, decimals: undefined } as unknown as TokenModel;

    expect(buildTokenMetaMap([broken])).toEqual({});
  });

  // Number(null) and Number('') are 0, which would show a raw amount unshifted.
  it.each([null, '', '-1'])('leaves out a token whose decimals are %j', (decimals) => {
    const broken = { ...SMLT, decimals } as unknown as TokenModel;

    expect(buildTokenMetaMap([broken])).toEqual({});
  });

  // A curated row whose decimals were unusable still carries its logo.
  it('keeps the logo of a token left out of the metadata for its decimals', () => {
    const noDecimals = { ...GNS, decimals: undefined } as unknown as TokenModel;

    expect(buildTokenMetaMap([noDecimals])).toEqual({});
    expect(buildTokenLogoMap([noDecimals])[GNS.tokenId]).toBe(GNS.image);
  });

  it('keeps a token whose decimals were stored as a numeric string', () => {
    const stringDecimals = { ...SMLT, decimals: '4' } as unknown as TokenModel;

    expect(buildTokenMetaMap([stringDecimals])[SMLT.tokenId]).toBe(stringDecimals);
  });

  it('keeps the first token of a realm on the package-path key', () => {
    const first = grc20('gno.land/r/demo/pad', 'AAA');
    const sibling = grc20('gno.land/r/demo/pad', 'BBB');

    expect(buildTokenMetaMap([first, sibling])['gno.land/r/demo/pad']).toBe(first);
    expect(buildTokenLogoMap([first, sibling])['gno.land/r/demo/pad']).toBe(first.image || null);
  });

  it('leaves cosmos tokens out of the account logo fallback', () => {
    const logos = buildAccountTokenLogoMap([gnot, SMLT, atone]);

    expect(Object.values(logos)).not.toContain(atone.image);
    expect(logos[SMLT.tokenId]).toBe(SMLT.image);
    expect(logos.ugnot).toBe(gnot.image);
  });
});

describe('resolveTransactionTokenImage', () => {
  const resourceLogos = buildTokenLogoMap([gnot, GNS, { ...SMLT, image: '' }]);
  const accountLogos = buildAccountTokenLogoMap([
    { ...GNS, image: 'https://api.example/gns.svg' },
    SMLT,
  ]);

  it('prefers the curated logo', () => {
    expect(resolveTransactionTokenImage(GNS.tokenId, resourceLogos, accountLogos)).toBe(
      GNS.image,
    );
  });

  it('falls back to the account token`s logo when the curated one is empty', () => {
    expect(resolveTransactionTokenImage(SMLT.tokenId, resourceLogos, accountLogos)).toBe(
      SMLT.image,
    );
  });

  it('returns null for a token neither source knows', () => {
    expect(
      resolveTransactionTokenImage('gno.land/r/demo/unknown.UNK', resourceLogos, accountLogos),
    ).toBeNull();
  });
});

describe('fallbackDenomOf', () => {
  it('shows the symbol of an unknown token path', () => {
    expect(fallbackDenomOf('gno.land/r/nym-smelt001/demo_grc20.SMLT')).toBe('SMLT');
  });

  it('shows the last segment of a bare package path', () => {
    expect(fallbackDenomOf('gno.land/r/gnoswap/gns')).toBe('gns');
  });

  // Balance rows pass a symbol, which must come back unchanged.
  it('leaves a plain denom or symbol untouched, dots included', () => {
    expect(fallbackDenomOf('ugnot')).toBe('ugnot');
    expect(fallbackDenomOf('GNS')).toBe('GNS');
    expect(fallbackDenomOf('a.b')).toBe('a.b');
  });

  it('keeps the old last-segment behavior for slash denoms that are not token paths', () => {
    expect(fallbackDenomOf('ibc/27394FB092D2ECCD56123C74F36E4C1F926001CEADA9CA97EA622B25F41E5EB2')).toBe(
      '27394FB092D2ECCD56123C74F36E4C1F926001CEADA9CA97EA622B25F41E5EB2',
    );
  });
});

describe('tokenResolutionRevision', () => {
  const revisionOf = (tokens: TokenModel[]): string =>
    tokenResolutionRevision(buildTokenMetaMap(tokens), buildTokenLogoMap(tokens));

  it('is stable for the same metadata', () => {
    expect(revisionOf([gnot, GNS])).toBe(revisionOf([{ ...gnot }, { ...GNS }]));
  });

  // The same keys and logo count, only the decimals differ.
  it('changes when only the decimals change', () => {
    expect(revisionOf([gnot, GNS])).not.toBe(revisionOf([gnot, { ...GNS, decimals: 4 }]));
  });

  it('changes when a symbol or a logo changes', () => {
    const base = revisionOf([gnot, GNS]);

    expect(revisionOf([gnot, { ...GNS, symbol: 'GNSX' }])).not.toBe(base);
    expect(revisionOf([gnot, { ...GNS, image: 'https://resource.example/other.svg' }])).not.toBe(
      base,
    );
  });
});

describe('maps with a stored token missing its package path', () => {
  const legacy = { ...GNS, pkgPath: undefined } as unknown as TokenModel;

  it('still keys the token by its token path without throwing', () => {
    expect(buildTokenMetaMap([legacy])[GNS.tokenId]).toBe(legacy);
    expect(buildTokenLogoMap([legacy])[GNS.tokenId]).toBe(GNS.image);
  });
});

describe('mergeResourceAndRegistryTokens', () => {
  const registryGns = { ...GNS, image: '', decimals: 6 };

  it('lists resource tokens first and adds only registry tokens they do not list', () => {
    const registryOnly = grc20('gno.land/r/demo/foo', 'FOO');

    expect(mergeResourceAndRegistryTokens([gnot, GNS], [registryGns, registryOnly])).toEqual([
      gnot,
      GNS,
      registryOnly,
    ]);
  });

  it('fills unusable resource decimals from the registry and keeps the curated logo', () => {
    const resourceGns = { ...GNS, decimals: undefined } as unknown as GRC20TokenModel;

    const [merged] = mergeResourceAndRegistryTokens([resourceGns], [registryGns]);

    expect(merged.decimals).toBe(6);
    expect(merged.image).toBe(GNS.image);
    expect(buildTokenLogoMap([merged])[GNS.tokenId]).toBe(GNS.image);
  });

  it('keeps usable resource decimals over the registry`s', () => {
    const resourceGns = { ...GNS, decimals: 4 };

    expect(mergeResourceAndRegistryTokens([resourceGns], [registryGns])[0].decimals).toBe(4);
  });
});

describe('resolveTokenAmount', () => {
  // The same steps useTokenMetainfo takes: resource + registry, then account fallback.
  const metaMapOf = (
    resource: TokenModel[],
    registry: GRC20TokenModel[],
    account: TokenModel[],
  ): Record<string, TokenModel> =>
    mergeTokenMetaMaps(
      buildTokenMetaMap(mergeResourceAndRegistryTokens(resource, registry)),
      buildTokenMetaMap(account),
    );

  const TST = grc20('gno.land/r/demo/tst', 'TST', { image: 'https://resource.example/tst.svg' });
  const nullDecimalsTst = { ...TST, decimals: null } as unknown as TokenModel;
  const raw = { value: '1000000', denom: TST.tokenId };

  it('shifts by the known decimals', () => {
    expect(resolveTokenAmount(raw, metaMapOf([TST], [], []))).toEqual({
      value: '1',
      denom: 'TST',
      resolved: true,
    });
  });

  it('keeps the base units and the symbol, marked unresolved, when no source knows the decimals', () => {
    expect(resolveTokenAmount(raw, metaMapOf([nullDecimalsTst], [], []))).toEqual({
      value: '1000000',
      denom: 'TST',
      resolved: false,
    });
  });

  it('resolves through the registry when the resource decimals are unusable', () => {
    expect(resolveTokenAmount(raw, metaMapOf([nullDecimalsTst], [TST], [])).resolved).toBe(true);
  });

  it('resolves through the account token when the resource decimals are unusable', () => {
    expect(resolveTokenAmount(raw, metaMapOf([nullDecimalsTst], [], [TST]))).toEqual({
      value: '1',
      denom: 'TST',
      resolved: true,
    });
  });

  it('does not mark an amount without a denom as unresolved', () => {
    expect(resolveTokenAmount({ value: '', denom: '' }, {}).resolved).toBe(true);
  });
});
