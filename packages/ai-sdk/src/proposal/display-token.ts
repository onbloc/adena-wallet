import { asRecord, isStrictLine } from '../guards';

/** A token as the service describes it, for amounts in its base units. */
export interface DisplayToken {
  path: string;
  symbol: string;
  decimals: number;
}

export const TOKEN_PATH = /^[A-Za-z0-9_./-]{1,200}$/;
const MAX_DECIMALS = 30;
const MAX_SYMBOL = 32;
const NATIVE_DENOM = 'ugnot';
const NATIVE_DECIMALS = 6;

export const isTokenDecimals = (token: string, decimals: unknown): decimals is number =>
  typeof decimals === 'number' && Number.isInteger(decimals) && decimals >= 0 && decimals <= MAX_DECIMALS
  && (token !== NATIVE_DENOM || decimals === NATIVE_DECIMALS);

export const isSymbol = (value: unknown): value is string => isStrictLine(value, MAX_SYMBOL);

export const readDisplayToken = (input: unknown): DisplayToken | null => {
  const { path, symbol, decimals } = asRecord(input) ?? {};
  return typeof path === 'string' && TOKEN_PATH.test(path) && isSymbol(symbol) && isTokenDecimals(path, decimals)
    ? { path, symbol, decimals }
    : null;
};
