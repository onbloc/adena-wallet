const SYMBOL = /^[A-Za-z0-9._-]{1,16}$/;
// Control and bidi/format characters that could disguise a token name.
const isUnsafeChar = (code: number): boolean =>
  code < 0x20 || (code >= 0x7f && code <= 0x9f) || (code >= 0x200b && code <= 0x200f) || (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069);

const stripUnsafe = (text: string): string => [...text].filter(char => !isUnsafeChar(char.codePointAt(0) ?? 0)).join('');

export const cleanText = (value: unknown, maxLength: number): string | null => {
  if (typeof value !== 'string') {
    return null;
  }

  const text = stripUnsafe(value).trim();

  return text.length > 0 && text.length <= maxLength ? text : null;
};

// A token symbol or name fit to show for signing; null when unusable.
export const cleanTokenSymbol = (value: unknown): string | null => {
  const symbol = cleanText(value, 16);

  return symbol && SYMBOL.test(symbol) ? symbol : null;
};

export const cleanTokenName = (value: unknown): string | null => cleanText(value, 64);
