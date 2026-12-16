// Checks for the JSON the agent server's tools return: a value that does not fit is dropped, never coerced.
export type Json = Record<string, unknown>;

export const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

export const text = (value: unknown, max = 512): string | undefined => (typeof value === 'string' && value.length <= max ? value : undefined);

// A raw integer amount in a smallest unit.
export const units = (value: unknown): string | undefined => (typeof value === 'string' && /^\d{1,78}$/.test(value) ? value : undefined);

export const list = (value: unknown, max: number): unknown[] => (Array.isArray(value) ? value.slice(0, max) : []);

// A decimal number the server sends as text (USD, APR, a price); exponent notation is allowed.
export const decimal = (value: unknown): string | undefined =>
  (typeof value === 'string' && value.length <= 128 && /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) ? value : undefined);

export const integer = (value: unknown, signed = false): number | undefined =>
  (typeof value === 'number' && Number.isSafeInteger(value) && (signed || value >= 0) ? value : undefined);
