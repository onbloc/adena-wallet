import { StorageConnectedAppRepository } from '../../../src/repositories/connected-app.repository';
import { ConnectedAppService } from '../../../src/services/connected-app.service';
import { MemoryKeyValueStore } from '../../../src/storage/memory-key-value-store';

const ORIGIN = 'https://dapp.example.com';
const OTHER = 'https://other.example.com';

describe('ConnectedAppService', () => {
  let now = 1000;
  let service: ConnectedAppService;

  beforeEach(() => {
    now = 1000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    service = new ConnectedAppService(new StorageConnectedAppRepository(new MemoryKeyValueStore()));
  });

  afterEach(() => jest.restoreAllMocks());

  it('notifies listeners when connections are removed, not when added', () => {
    const removed = jest.fn();
    const stop = service.onRemoved(removed);

    service.touch(ORIGIN, { name: 'D' }, 'a1', 'n1');
    expect(removed).not.toHaveBeenCalled();

    service.disconnect(ORIGIN);
    service.removeAccount('a1');
    service.clear();
    expect(removed).toHaveBeenCalledTimes(3);

    stop();
    service.clear();
    expect(removed).toHaveBeenCalledTimes(3);
  });

  it('tells connect listeners whether a connect created the connection or refreshed it', () => {
    const connected = jest.fn();
    const stop = service.onConnected(connected);

    service.touch(ORIGIN, { name: 'D' }, 'a1', 'n1');
    now = 2000;
    service.touch(ORIGIN, { name: 'D' }, 'a1', 'n1');
    service.markUsed(ORIGIN, 'a1', 'n2');
    expect(connected.mock.calls).toEqual([
      [expect.objectContaining({ networkId: 'n1', lastUsedAt: 1000 }), true],
      [expect.objectContaining({ networkId: 'n1', lastUsedAt: 2000 }), false],
    ]);

    stop();
    service.touch(ORIGIN, { name: 'D' }, 'a1', 'n3');
    expect(connected).toHaveBeenCalledTimes(2);
  });

  it('removes one connection without a caller package and tells removal listeners', () => {
    const removed = jest.fn();

    service.onRemoved(removed);
    service.touch(ORIGIN, { name: 'D' }, 'a1', 'n1');
    service.touch(ORIGIN, { name: 'D' }, 'a1', 'n2');
    service.touch(ORIGIN, { name: 'D' }, 'a1', 'n1', 'com.example.app');
    service.remove(ORIGIN, 'a1', 'n1');

    expect(service.getConnectedApps().map(app => `${app.networkId}/${app.callerPackage ?? '-'}`).sort()).toEqual(['n1/com.example.app', 'n2/-']);
    expect(removed).toHaveBeenCalledTimes(1);
  });

  it('records a new connection', () => {
    expect(service.touch(ORIGIN, { name: 'Example', icon: 'https://dapp.example.com/icon.png' }, 'a', 'net-1')).toEqual({
      origin: ORIGIN, name: 'Example', icon: 'https://dapp.example.com/icon.png', accountId: 'a', networkId: 'net-1', connectedAt: 1000, lastUsedAt: 1000,
    });
    expect(service.getConnectedApps()).toHaveLength(1);
  });

  it('refreshes an existing connection in place, keeping connectedAt', () => {
    service.touch(ORIGIN, { name: 'Old name' }, 'a', 'net-1');
    now = 5000;
    const updated = service.touch(ORIGIN, { name: 'New name' }, 'a', 'net-1');

    expect(updated).toMatchObject({ name: 'New name', connectedAt: 1000, lastUsedAt: 5000 });
    expect(service.getConnectedApps()).toEqual([updated]);
  });

  it('scopes connections per account and network', () => {
    service.touch(ORIGIN, { name: 'Example' }, 'a', 'net-1');
    service.touch(ORIGIN, { name: 'Example' }, 'a', 'net-2');
    service.touch(ORIGIN, { name: 'Example' }, 'b', 'net-1');

    expect(service.getConnectedApps()).toHaveLength(3);
    expect(service.find(ORIGIN, 'a', 'net-2')).toMatchObject({ accountId: 'a', networkId: 'net-2' });
    expect(service.find(ORIGIN, 'c', 'net-1')).toBeUndefined();
    expect(service.find(OTHER, 'a', 'net-1')).toBeUndefined();
  });

  it('treats a connection on any network as connected for that account only', () => {
    service.touch(ORIGIN, { name: 'Example' }, 'a', 'net-1');

    expect(service.isConnected(ORIGIN, 'a')).toBe(true);
    expect(service.isConnected(ORIGIN, 'b')).toBe(false);
    expect(service.isConnected(OTHER, 'a')).toBe(false);
  });

  it('sorts by most recent use', () => {
    service.touch(ORIGIN, { name: 'First' }, 'a', 'net-1');
    now = 2000;
    service.touch(OTHER, { name: 'Second' }, 'a', 'net-1');
    now = 3000;
    service.touch(ORIGIN, { name: 'First' }, 'a', 'net-1');

    expect(service.getConnectedApps().map(app => app.origin)).toEqual([ORIGIN, OTHER]);
  });

  it('disconnects an origin for every account and network', () => {
    service.touch(ORIGIN, { name: 'Example' }, 'a', 'net-1');
    service.touch(ORIGIN, { name: 'Example' }, 'b', 'net-2');
    service.touch(OTHER, { name: 'Other' }, 'a', 'net-1');
    service.disconnect(ORIGIN);

    expect(service.getConnectedApps().map(app => app.origin)).toEqual([OTHER]);
  });

  it('disconnects an origin for one account only', () => {
    service.touch(ORIGIN, { name: 'Example' }, 'a', 'net-1');
    service.touch(ORIGIN, { name: 'Example' }, 'a', 'net-2');
    service.touch(ORIGIN, { name: 'Example' }, 'b', 'net-1');
    service.disconnect(ORIGIN, 'a');

    expect(service.getConnectedApps().map(app => [app.origin, app.accountId])).toEqual([[ORIGIN, 'b']]);
  });

  it('drops the connections of a removed account', () => {
    service.touch(ORIGIN, { name: 'Example' }, 'a', 'net-1');
    service.touch(ORIGIN, { name: 'Example' }, 'b', 'net-1');
    service.removeAccount('a');

    expect(service.getConnectedApps().map(app => app.accountId)).toEqual(['b']);
    expect(service.isConnected(ORIGIN, 'a')).toBe(false);
  });

  it('clears everything', () => {
    service.touch(ORIGIN, { name: 'Example' }, 'a', 'net-1');
    service.clear();

    expect(service.getConnectedApps()).toEqual([]);
  });
  it('marks a transaction without replacing the metadata stored at connect time', () => {
    service.touch(ORIGIN, { name: 'Example', icon: 'https://dapp.example.com/icon.png' }, 'a', 'net-1');
    now = 5000;

    expect(service.markUsed(ORIGIN, 'a', 'net-1')).toMatchObject({ name: 'Example', icon: 'https://dapp.example.com/icon.png', connectedAt: 1000, lastUsedAt: 5000 });
    expect(service.markUsed(ORIGIN, 'a', 'net-2')).toMatchObject({ name: 'Example', networkId: 'net-2', connectedAt: 5000 });
    expect(service.markUsed(OTHER, 'a', 'net-1')).toBeUndefined();
    expect(service.getConnectedApps()).toHaveLength(2);
  });

  it('keeps connections of different caller packages apart', () => {
    service.touch(ORIGIN, { name: 'Example' }, 'a', 'net-1', 'com.example.app');

    expect(service.isConnected(ORIGIN, 'a', 'com.example.app')).toBe(true);
    expect(service.isConnected(ORIGIN, 'a', 'com.other.app')).toBe(false);
    expect(service.isConnected(ORIGIN, 'a')).toBe(false);
    expect(service.markUsed(ORIGIN, 'a', 'net-1', 'com.other.app')).toBeUndefined();
    service.touch(ORIGIN, { name: 'Example' }, 'a', 'net-1');
    expect(service.getConnectedApps()).toHaveLength(2);
    expect(service.find(ORIGIN, 'a', 'net-1', 'com.example.app')).toMatchObject({ callerPackage: 'com.example.app' });
    expect(service.find(ORIGIN, 'a', 'net-1')?.callerPackage).toBeUndefined();
  });
});
