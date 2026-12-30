import { sendGate } from './send-gate';

describe('sendGate', () => {
  const EXPIRES_AT = 2_000;
  const open = (holds: () => Promise<boolean>, signal = new AbortController().signal) => {
    const onSending = vi.fn();
    return { onSending, gate: sendGate(holds, { signal, expiresAt: EXPIRES_AT, onSending }) };
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('stays closed after it held back the first request', async () => {
    const holds = vi.fn(async () => true).mockResolvedValueOnce(false);
    const { gate, onSending } = open(holds);
    expect(await gate.maySend()).toBe(false);
    expect(await gate.maySend()).toBe(false);
    expect(gate).toMatchObject({ sent: false, requests: 0, held: 'refused' });
    expect(holds).toHaveBeenCalledOnce();
    expect(onSending).not.toHaveBeenCalled();
  });

  it('lets nothing through that was being checked when it was closed', async () => {
    let answer = (_holds: boolean): void => undefined;
    const { gate, onSending } = open(() => new Promise(resolve => (answer = resolve)));
    const asked = gate.maySend();
    gate.close();
    answer(true);
    expect(await asked).toBe(false);
    expect(gate.sent).toBe(false);
    expect(onSending).not.toHaveBeenCalled();
  });

  it('tells an expiry during the check from a refusal', async () => {
    const { gate } = open(async () => {
      vi.setSystemTime(EXPIRES_AT);
      return true;
    });
    expect(await gate.maySend()).toBe(false);
    expect(gate.held).toBe('expired');
  });

  it('takes a cancel only until the first request', async () => {
    const controller = new AbortController();
    const { gate, onSending } = open(async () => true, controller.signal);
    expect(await gate.maySend()).toBe(true);
    controller.abort();
    expect(await gate.maySend()).toBe(true);
    expect(gate.requests).toBe(2);
    expect(onSending).toHaveBeenCalledOnce();
  });
});
