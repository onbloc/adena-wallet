import { Network } from '../domain/network';
import { ChainRegistry } from '../repositories/chain/chain-registry';
import { RecentRecipientRepository } from '../repositories/recent-recipient.repository';

export const RECENT_RECIPIENT_LIMIT = 5;

// The latest recipients of sends from this device. Names are not stored: the address book is read when listing,
// so a rename shows up at once.
export class RecentRecipientService {
  constructor(private readonly repository: RecentRecipientRepository, private readonly chainRegistry: ChainRegistry) {}

  // Canonical addresses valid on the network, each once, newest first.
  getFor(network: Network): string[] {
    const chain = this.chainRegistry.forNetwork(network);
    const addresses = this.repository.get(network.id).flatMap((item) => {
      const address = chain.normalizeAddress(item, network);

      return address === null ? [] : [address];
    });

    return [...new Set(addresses)].slice(0, RECENT_RECIPIENT_LIMIT);
  }

  // bech32 is case-insensitive, so `G1…` and `g1…` are one entry; a repeat moves it to the front.
  record(network: Network, address: string): void {
    const recorded = this.chainRegistry.forNetwork(network).normalizeAddress(address.trim(), network);

    if (recorded === null) {
      return;
    }

    this.repository.save(network.id, [recorded, ...this.getFor(network).filter(item => item !== recorded)].slice(0, RECENT_RECIPIENT_LIMIT));
  }
}
