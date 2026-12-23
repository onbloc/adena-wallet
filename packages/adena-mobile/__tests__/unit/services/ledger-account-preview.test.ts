import { LedgerAccountCandidate } from '../../../src/services/ledger.service';
import { LEDGER_ACCOUNT_PAGE_SIZE, loadLedgerAccountPage } from '../../../src/services/ledger-account-preview';

const keyOf = (hdIndex: number): string => `pk-${hdIndex}`;

// A device that answers any index; `calls` records each page it was asked for.
const device = () => {
  const calls: [number, number][] = [];
  const load = async (from: number, count: number): Promise<LedgerAccountCandidate[]> => {
    calls.push([from, count]);
    return Array.from({ length: count }, (_, offset) => ({ hdIndex: from + offset, publicKey: keyOf(from + offset) }));
  };

  return { calls, load };
};

describe('loadLedgerAccountPage', () => {
  it('reads five accounts at a time and leaves out keys already in the wallet', async () => {
    const { calls, load } = device();
    const existing = new Set([keyOf(1), keyOf(3)]);
    const page = await loadLedgerAccountPage(load, 0, publicKey => existing.has(publicKey));

    expect(calls).toEqual([[0, LEDGER_ACCOUNT_PAGE_SIZE]]);
    expect(page).toEqual({ accounts: [0, 2, 4].map(hdIndex => ({ hdIndex, publicKey: keyOf(hdIndex) })), next: 5 });
  });

  it('continues from the given index', async () => {
    const { calls, load } = device();

    expect((await loadLedgerAccountPage(load, 5, () => false)).accounts.map(account => account.hdIndex)).toEqual([5, 6, 7, 8, 9]);
    expect(calls).toEqual([[5, 5]]);
  });

  it('passes over pages holding only known accounts', async () => {
    const { calls, load } = device();
    const page = await loadLedgerAccountPage(load, 0, publicKey => Number(publicKey.slice(3)) < 12);

    expect(calls).toEqual([[0, 5], [5, 5], [10, 5]]);
    expect(page).toEqual({ accounts: [12, 13, 14].map(hdIndex => ({ hdIndex, publicKey: keyOf(hdIndex) })), next: 15 });
  });

  it('stops after four pages when every account is known', async () => {
    const { calls, load } = device();

    expect(await loadLedgerAccountPage(load, 0, () => true)).toEqual({ accounts: [], next: 20 });
    expect(calls).toHaveLength(4);
  });

  it('surfaces a device failure', async () => {
    await expect(loadLedgerAccountPage(async () => {
      throw new Error('disconnected');
    }, 0, () => false)).rejects.toThrow('disconnected');
  });
});
