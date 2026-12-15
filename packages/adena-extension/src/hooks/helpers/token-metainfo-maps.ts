import { parseTokenPath } from '@common/utils/grc20-token-path';
import { isGRC20TokenModel, isNativeTokenModel } from '@common/validation/validation-token';
import { TokenModel } from '@types';

export function makeTokenKeyByDenom(denom: string): string {
  return `${denom.toLowerCase()}`;
}

export function makeTokenKeyByPackagePath(packagePath: string): string {
  return `${packagePath.toLowerCase()}`;
}

export function makeTokenKey(token: TokenModel): string {
  if (isNativeTokenModel(token)) {
    return makeTokenKeyByDenom(token.denom);
  }
  if (isGRC20TokenModel(token)) {
    // GRC20 identity is the token path so two symbols in the same realm don't
    // share a key. A packagePath-only fallback key is added at map build time
    // for transaction history, which carries only the realm path.
    return token.tokenId;
  }
  return `${token.symbol}`;
}

/** Metadata by native denom, token path and package path; a realm's first token keeps the package key. */
export function buildTokenMetaMap(tokens: TokenModel[]): Record<string, TokenModel> {
  return tokens.reduce<Record<string, TokenModel>>((acc, current) => {
    // Shifting by a missing decimals throws; a numeric string still works.
    if (!Number.isInteger(Number(current.decimals))) {
      return acc;
    }
    if (isNativeTokenModel(current)) {
      acc[current.denom] = current;
    }
    if (isGRC20TokenModel(current)) {
      acc[current.tokenId] = current;
      if (typeof current.pkgPath === 'string' && !(current.pkgPath in acc)) {
        acc[current.pkgPath] = current;
      }
    }
    return acc;
  }, {});
}

/** Logo per token key, keyed like {@link buildTokenMetaMap}. */
export function buildTokenLogoMap(tokens: TokenModel[]): Record<string, string | null> {
  return tokens.reduce<Record<string, string | null>>((accum, current) => {
    const image = current.image || null;
    if (isGRC20TokenModel(current)) {
      accum[current.tokenId] = image;
      if (typeof current.pkgPath !== 'string') {
        return accum;
      }
      const pkgKey = makeTokenKeyByPackagePath(current.pkgPath);
      if (!(pkgKey in accum)) {
        accum[pkgKey] = image;
      }
      return accum;
    }
    accum[makeTokenKey(current)] = image;
    return accum;
  }, {});
}

/** Unknown token: the symbol of a token path, otherwise the last path segment. */
export function fallbackDenomOf(denom: string): string {
  if (denom.includes('/')) {
    const parsed = parseTokenPath(denom);
    if (parsed) {
      return parsed.symbol;
    }
  }
  const paths = denom.split('/');
  return paths[paths.length - 1] || denom;
}

/** Account tokens fill gaps in the resource/registry map without overriding it. */
export function mergeTokenMetaMaps(
  resourceMap: Record<string, TokenModel>,
  accountMap: Record<string, TokenModel>,
): Record<string, TokenModel> {
  return { ...accountMap, ...resourceMap };
}

/** Account Gno token logos; cosmos images are not usable logos, so they are left out. */
export function buildAccountTokenLogoMap(tokens: TokenModel[]): Record<string, string | null> {
  return buildTokenLogoMap(
    tokens.filter(token => isNativeTokenModel(token) || isGRC20TokenModel(token)),
  );
}

/** Same order as the token rows: curated logo first, then the account token's. */
export function resolveTransactionTokenImage(
  denom: string,
  resourceLogoMap: Record<string, string | null>,
  accountLogoMap: Record<string, string | null>,
): string | null {
  return resourceLogoMap[denom] || accountLogoMap[denom] || null;
}

/** Content revision of what history rows resolve (keys, symbols, decimals, logos). */
export function tokenResolutionRevision(
  metaMap: Record<string, TokenModel>,
  ...logoMaps: Record<string, string | null>[]
): string {
  // FNV-1a (32-bit); 0x1e separates entries.
  let hash = 0x811c9dc5;
  const add = (text: string): void => {
    for (let i = 0; i < text.length; i++) {
      hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
    }
    hash = Math.imul(hash ^ 0x1e, 0x01000193);
  };
  for (const [key, token] of Object.entries(metaMap)) {
    add(`${key}\u0000${token.symbol}\u0000${token.decimals}`);
  }
  logoMaps.forEach((logoMap, index) => {
    add(`#${index}`);
    for (const [key, image] of Object.entries(logoMap)) {
      add(`${key}\u0000${image ?? ''}`);
    }
  });
  return (hash >>> 0).toString(16);
}
