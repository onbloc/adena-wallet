// GRC20 identity is the registry key "{pkgPath}.{symbol}"; the symbol starts after the first "." of the last segment.
export const parseRegistryKey = (key: string): { pkgPath: string; symbol: string } | null => {
  const slash = key.lastIndexOf('/');
  const dot = key.indexOf('.', slash + 1);

  if (slash < 0 || dot < 0 || dot === key.length - 1) {
    return null;
  }

  return { pkgPath: key.slice(0, dot), symbol: key.slice(dot + 1) };
};

// A typed value worth a registry lookup: a package path ending in ".{symbol}".
export const looksLikeTokenKey = (value: string): boolean => /\/[^/]+\.[^./]+$/.test(value);

export const toRegistryKey = (pkgPath: string, symbol: string): string => `${pkgPath}.${symbol}`;

// On-chain token ids end in a gno seqid, lowercase cford32: 7 characters (first 0-f), or 13 (first g-z) from 2^34.
const TOKEN_SEQUENCE = /^(.+\/[^/]+\.[^./]+)\.(?:\d+|[0-9a-f][0-9a-hjkmnp-tv-z]{6}|[ghjkmnp-tv-z][0-9a-hjkmnp-tv-z]{12})$/;

// "{pkgPath}.{symbol}.{seq}" -> "{pkgPath}.{symbol}".
export const stripTokenSequence = (tokenId: string): string => {
  const match = TOKEN_SEQUENCE.exec(tokenId);

  return match ? match[1] : tokenId;
};
