import { StorageKey } from '../../../src/migration/storage-keys';
import { StorageRecentRecipientRepository } from '../../../src/repositories/recent-recipient.repository';
import { RECENT_RECIPIENT_LIMIT, RecentRecipientService } from '../../../src/services/recent-recipient.service';
import { MemoryKeyValueStore } from '../../../src/storage/memory-key-value-store';
import { COSMOS_NETWORK, createFakeRegistry, GNO_NETWORK } from '../../helpers/service-fakes';

const setup = () => {
  const { registry, modules } = createFakeRegistry();
  const store = new MemoryKeyValueStore();

  // Bech32 is case-insensitive: the canonical form is lowercase.
  modules.gno.chain.normalizeAddress.mockImplementation((address: string) => (address.toLowerCase().startsWith('g1') ? address.toLowerCase() : null));

  return { service: new RecentRecipientService(new StorageRecentRecipientRepository(store), registry), store };
};

describe('RecentRecipientService', () => {
  it('lists the latest recipients first', () => {
    const { service } = setup();

    expect(service.getFor(GNO_NETWORK)).toEqual([]);
    service.record(GNO_NETWORK, 'g1a');
    service.record(GNO_NETWORK, 'g1b');
    expect(service.getFor(GNO_NETWORK)).toEqual(['g1b', 'g1a']);
  });

  it('lists an address once, moving a repeat to the front, whatever its case', () => {
    const { service } = setup();

    service.record(GNO_NETWORK, 'g1a');
    service.record(GNO_NETWORK, 'g1b');
    service.record(GNO_NETWORK, ' G1A ');
    expect(service.getFor(GNO_NETWORK)).toEqual(['g1a', 'g1b']);
  });

  it(`keeps only the latest ${RECENT_RECIPIENT_LIMIT}`, () => {
    const { service } = setup();

    ['g1a', 'g1b', 'g1c', 'g1d', 'g1e', 'g1f'].forEach(address => service.record(GNO_NETWORK, address));
    expect(service.getFor(GNO_NETWORK)).toEqual(['g1f', 'g1e', 'g1d', 'g1c', 'g1b']);
    // A repeat at the limit evicts nobody.
    service.record(GNO_NETWORK, 'g1c');
    expect(service.getFor(GNO_NETWORK)).toEqual(['g1c', 'g1f', 'g1e', 'g1d', 'g1b']);
  });

  it('keeps each network apart', () => {
    const { service } = setup();

    service.record(GNO_NETWORK, 'g1a');
    service.record(COSMOS_NETWORK, 'atone1x');
    expect(service.getFor(GNO_NETWORK)).toEqual(['g1a']);
    expect(service.getFor(COSMOS_NETWORK)).toEqual(['atone1x']);
  });

  it('ignores an address that is not valid on the network', () => {
    const { service } = setup();

    service.record(GNO_NETWORK, 'atone1x');
    service.record(GNO_NETWORK, '');
    expect(service.getFor(GNO_NETWORK)).toEqual([]);
  });

  it('lists stored data defensively: drops invalid, repeated and surplus entries', () => {
    const { service, store } = setup();

    store.setString(StorageKey.RECENT_RECIPIENTS, JSON.stringify({
      [GNO_NETWORK.id]: ['g1a', 'atone1x', 'G1A', 'g1b', 'g1c', 'g1d', 'g1e', 'g1f'],
    }));
    expect(service.getFor(GNO_NETWORK)).toEqual(['g1a', 'g1b', 'g1c', 'g1d', 'g1e']);
  });
});
