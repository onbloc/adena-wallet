const MAX_TOKEN_DECIMALS = 255;

/**
 * Token decimals as an integer in [0, 255], or null when unusable. Accepts a
 * number or a digits-only string; `Number(null)` and `Number('')` would read as 0.
 */
export function parseTokenDecimals(value: unknown): number | null {
  const decimals
    = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isInteger(decimals) && decimals >= 0 && decimals <= MAX_TOKEN_DECIMALS
    ? decimals
    : null;
}
