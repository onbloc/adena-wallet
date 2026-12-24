export type JsonRecord = Record<string, unknown>;

export const asRecord = (value: unknown): JsonRecord | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : null;

export const hasExactKeys = (value: JsonRecord, keys: readonly string[]): boolean => {
  const actual = Object.keys(value);
  return actual.length === keys.length && actual.every(key => keys.includes(key));
};

// A date without a zone would be read in the user's own time zone.
const ZONED_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/** Unix time in milliseconds, or null when it is not a date with a zone. */
export const parseZonedDate = (value: unknown): number | null => {
  const time = typeof value === 'string' && ZONED_DATE.test(value) ? Date.parse(value) : NaN;
  return Number.isNaN(time) ? null : time;
};

/** An unsigned integer in base units. */
export const isUnsignedAmount = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:0|[1-9]\d{0,77})$/.test(value);

export const isPositiveInteger = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) > 0;

export const isLabel = (value: unknown, maxLength = 200): value is string =>
  typeof value === 'string' && value.trim() !== '' && value.length <= maxLength;

// Line breaks are control characters too. U+FE0F only changes how an emoji looks.
const HIDDEN = /(?!\ufe0f)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;

/** One line with nothing in it that the user cannot see. */
export const isLine = (value: unknown, maxLength = 200): value is string =>
  isLabel(value, maxLength) && !HIDDEN.test(value);
