import { EnglishMnemonic } from 'adena-module';

const PHRASE_LENGTHS = [12, 15, 18, 21, 24];
const WORDS: ReadonlySet<string> = new Set(EnglishMnemonic.wordlist);

const isSeedPhrase = (words: string[]): boolean => {
  try {
    return Boolean(new EnglishMnemonic(words.join(' ')));
  }
  catch {
    return false;
  }
};

/** Whether a valid seed phrase is anywhere in the text, however its words are separated. */
export const holdsSeedPhrase = (text: string): boolean => {
  const words = text.normalize('NFKD').toLowerCase().match(/[a-z]+/g) ?? [];
  let start = 0;
  // Only words of the list in a row can be a phrase, so ordinary text costs next to nothing.
  for (let end = 1; end <= words.length; end++) {
    if (!WORDS.has(words[end - 1])) start = end;
    else if (PHRASE_LENGTHS.some(length => end - start >= length && isSeedPhrase(words.slice(end - length, end)))) return true;
  }
  return false;
};

/** 32 bytes in hex. A transaction hash looks the same. */
export const holdsPrivateKey = (text: string): boolean =>
  /(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/i.test(text);

export type SecretKind = 'seed_phrase' | 'private_key';

/**
 * Why a message must not be sent as it is, or null. `unconfirmed` is what the user wrote of it: the
 * wallet quotes transaction hashes itself, so 64 hex characters are held back only there.
 */
export const secretInMessage = (message: string, unconfirmed: string): SecretKind | null => {
  if (holdsSeedPhrase(message)) return 'seed_phrase';
  return holdsPrivateKey(unconfirmed) ? 'private_key' : null;
};
