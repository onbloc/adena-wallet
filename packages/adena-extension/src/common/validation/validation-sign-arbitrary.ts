import { MAX_ARBITRARY_MESSAGE_BYTES, SignArbitraryParams } from '@inject/types';
import { validateAddress, validateArbitraryData, validateArbitraryPurpose } from 'adena-module';

// Request-level checks for `SignArbitrary`. Whether the signer is the account
// actually connected, and whether the signing key derives it, are decided
// later — here we only reject requests that are malformed on their face.

/** Why a `SignArbitrary` request is malformed, or `null` when it is not. */
export function getSignArbitraryParamsError(params: unknown): string | null {
  if (typeof params !== 'object' || params === null) {
    return 'SignArbitrary expects { signer, data, purpose }';
  }

  const candidate = params as Record<string, unknown>;
  if (typeof candidate.signer !== 'string' || !validateAddress(candidate.signer)) {
    return 'signer must be a bech32 address';
  }

  if (typeof candidate.data !== 'string') {
    return 'data must be a string';
  }
  const dataError = validateArbitraryData(candidate.data);
  if (dataError) {
    return dataError;
  }

  // Measured in UTF-8 bytes rather than characters: the popup URL budget this
  // protects is spent in bytes, and one emoji costs four of them.
  if (new TextEncoder().encode(candidate.data).length > MAX_ARBITRARY_MESSAGE_BYTES) {
    return `data is over ${MAX_ARBITRARY_MESSAGE_BYTES} UTF-8 bytes`;
  }

  if (candidate.purpose === undefined) {
    return 'purpose is required (e.g. "auth/SignIn"): SignArbitrary signs the gno sign-data format';
  }
  if (typeof candidate.purpose !== 'string') {
    return 'purpose must be a string';
  }
  return validateArbitraryPurpose(candidate.purpose);
}

export function validateSignArbitraryParams(params: unknown): params is SignArbitraryParams {
  return getSignArbitraryParamsError(params) === null;
}
