import { randomBytes } from '@noble/hashes/utils.js';

export class Random {
  /**
   * Returns `count` cryptographically secure random bytes.
   * Throws when `globalThis.crypto.getRandomValues` is unavailable.
   */
  public static getBytes(count: number): Uint8Array {
    return randomBytes(count);
  }
}
