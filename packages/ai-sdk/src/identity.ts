/** The only account shape this package knows; the wallet maps its account types onto it. */
export interface WalletIdentity {
  chainId: string;
  /** Holds the funds and owns the chats. The master address for a session account. */
  owner: string;
  /** Address of the key that signs. Equals `owner` for a regular account. */
  signer: string;
}

export const identityKey = ({ chainId, owner, signer }: WalletIdentity): string =>
  [chainId, owner, signer].join('|');
