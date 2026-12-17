import BleTransport from '@ledgerhq/react-native-hw-transport-ble';
import { EventEmitter } from 'events';

import { LedgerError, LedgerErrorKind } from '../../../../src/crypto/ledger/ledger-errors';
import { bleLedgerTransportFactory } from '../../../../src/infrastructure/ledger/ble-ledger-transport';

// The SDK's transport cache: `open` hands back the cached link until its disconnect event removes it.
const cache = new Map<string, FakeTransport>();

class FakeTransport extends EventEmitter {
  isConnected = true;
  readonly device = { localName: 'Nano X' };

  constructor(readonly id: string) {
    super();
  }

  disconnected(): void {
    this.isConnected = false;
    cache.delete(this.id);
    this.emit('disconnect');
  }
}

const open = jest.mocked(BleTransport.open);
const disconnectDevice = jest.mocked(BleTransport.disconnectDevice);
const opened: FakeTransport[] = [];
// When the disconnect event follows a disconnect call; null: not until the test sends it.
let eventAfterMs: number | null = 0;

const settle = (ms: number): Promise<void> => jest.advanceTimersByTimeAsync(ms);

describe('bleLedgerTransportFactory', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    cache.clear();
    opened.length = 0;
    eventAfterMs = 0;
    open.mockReset().mockImplementation((async (id: string) => {
      const transport = cache.get(id) ?? new FakeTransport(id);

      cache.set(id, transport);
      opened.push(transport);
      return transport;
    }) as never);
    disconnectDevice.mockReset().mockImplementation(async (id: string) => {
      const transport = cache.get(id);

      if (transport && eventAfterMs !== null) {
        setTimeout(() => transport.disconnected(), eventAfterMs);
      }
    });
  });

  afterEach(() => jest.useRealTimers());

  it('reopens a fresh link once the disconnect event arrived', async () => {
    const first = await bleLedgerTransportFactory.connect('device-a', 1_000);

    eventAfterMs = 500;
    const closing = first.close();

    await settle(500);
    await closing;
    await bleLedgerTransportFactory.connect('device-a', 1_000);

    expect(opened[1]).not.toBe(opened[0]);
    expect(disconnectDevice).toHaveBeenCalledTimes(1);
  });

  it('never hands back a link whose disconnect event has not arrived, and reopens once it does', async () => {
    const first = await bleLedgerTransportFactory.connect('device-b', 1_000);

    eventAfterMs = null;
    const closing = first.close();

    // Closing stays bounded without the event.
    await settle(3_000);
    await closing;

    const retry = bleLedgerTransportFactory.connect('device-b', 1_000).catch((error: unknown) => error);

    await settle(3_000);
    const error = await retry;

    expect(error).toBeInstanceOf(LedgerError);
    expect((error as LedgerError).kind).toBe(LedgerErrorKind.BUSY);
    expect((error as LedgerError).retryable).toBe(true);
    expect(open).toHaveBeenCalledTimes(1);
    // The retry asked for the disconnect again.
    expect(disconnectDevice).toHaveBeenCalledTimes(2);

    opened[0].disconnected();
    await settle(0);
    await bleLedgerTransportFactory.connect('device-b', 1_000);
    expect(opened[1]).not.toBe(opened[0]);
  });

  it('a cancel while the retry waits for the teardown opens nothing, even once the event arrives', async () => {
    const first = await bleLedgerTransportFactory.connect('device-d', 1_000);

    eventAfterMs = null;
    const closing = first.close();

    await settle(3_000);
    await closing;

    const retry = bleLedgerTransportFactory.connect('device-d', 1_000).catch((error: unknown) => error);

    await settle(500);
    await bleLedgerTransportFactory.cancelConnect('device-d');
    const error = await retry;

    expect(error).toBeInstanceOf(LedgerError);
    expect((error as LedgerError).kind).toBe(LedgerErrorKind.CANCELLED);

    opened[0].disconnected();
    await settle(3_000);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('reopens when the late disconnect event arrives while the retry waits', async () => {
    const first = await bleLedgerTransportFactory.connect('device-c', 1_000);

    eventAfterMs = null;
    const closing = first.close();

    await settle(3_000);
    await closing;

    eventAfterMs = 1_000;
    const retry = bleLedgerTransportFactory.connect('device-c', 1_000);

    await settle(1_000);
    await retry;
    expect(opened[1]).not.toBe(opened[0]);
  });
});
