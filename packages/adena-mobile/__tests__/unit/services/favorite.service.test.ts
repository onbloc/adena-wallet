import { StorageKey } from '../../../src/migration/storage-keys';
import { StorageFavoriteRepository } from '../../../src/repositories/favorite.repository';
import { FavoriteService } from '../../../src/services/favorite.service';
import { MemoryKeyValueStore } from '../../../src/storage/memory-key-value-store';

const setup = (): { store: MemoryKeyValueStore; service: FavoriteService } => {
  const store = new MemoryKeyValueStore();

  return { store, service: new FavoriteService(new StorageFavoriteRepository(store)) };
};

describe('FavoriteService', () => {
  it('stars and unstars a token, newest first', () => {
    const { service } = setup();

    expect(service.toggleToken('n1', 'ugnot')).toBe(true);
    expect(service.toggleToken('n1', 'gno.land/r/demo/foo.FOO')).toBe(true);
    expect(service.get('n1').tokens).toEqual(['gno.land/r/demo/foo.FOO', 'ugnot']);
    expect(service.toggleToken('n1', 'ugnot')).toBe(false);
    expect(service.isTokenFavorite('n1', 'ugnot')).toBe(false);
    expect(service.get('n1').tokens).toEqual(['gno.land/r/demo/foo.FOO']);
  });

  it('keeps tokens, collections and networks apart', () => {
    const { service } = setup();

    service.toggleToken('n1', 'a');
    service.toggleCollection('n1', 'c');
    service.toggleToken('n2', 'b');

    expect(service.get('n1')).toEqual({ tokens: ['a'], collections: ['c'] });
    expect(service.get('n2')).toEqual({ tokens: ['b'], collections: [] });
    expect(service.isCollectionFavorite('n1', 'c')).toBe(true);
    expect(service.isCollectionFavorite('n2', 'c')).toBe(false);
  });

  it('persists across service instances', () => {
    const { store, service } = setup();

    service.toggleToken('n1', 'a');

    expect(new FavoriteService(new StorageFavoriteRepository(store)).get('n1').tokens).toEqual(['a']);
  });

  it('reads a token starred with its sequence under its registry key, once', () => {
    const { store, service } = setup();
    const id = 'gno.land/r/demo/ponzi.PONZI';

    store.setString(StorageKey.FAVORITES, JSON.stringify({ n1: { tokens: [`${id}.000000a`, 'ugnot', id], collections: [`${id}.000000a`] } }));

    expect(service.get('n1')).toEqual({ tokens: [id, 'ugnot'], collections: [`${id}.000000a`] });
    expect(service.toggleToken('n1', id)).toBe(false);
    expect(service.get('n1').tokens).toEqual(['ugnot']);
  });

  it('returns a stable snapshot until something changes, and notifies subscribers', () => {
    const { service } = setup();
    const listener = jest.fn();
    const unsubscribe = service.subscribe(listener);
    const before = service.get('n1');

    expect(service.get('n1')).toBe(before);
    service.toggleToken('n1', 'a');
    expect(service.get('n1')).not.toBe(before);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    service.toggleToken('n1', 'b');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('reads a corrupt or partial document as empty', () => {
    const { store, service } = setup();

    store.setString(StorageKey.FAVORITES, JSON.stringify({ n1: { tokens: 'x' } }));

    expect(service.get('n1')).toEqual({ tokens: [], collections: [] });
  });

  it('drops cached snapshots on reset so a wiped store is read again', () => {
    const { store, service } = setup();
    const listener = jest.fn();

    service.toggleToken('n1', 'a');
    service.subscribe(listener);
    store.clearAll();
    expect(service.get('n1').tokens).toEqual(['a']);

    service.reset();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(service.get('n1').tokens).toEqual([]);
  });
});
