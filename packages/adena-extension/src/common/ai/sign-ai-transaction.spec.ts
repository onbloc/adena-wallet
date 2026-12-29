const openConnected = vi.hoisted(() => vi.fn());
vi.mock('adena-module', async importOriginal => ({
  ...(await importOriginal<object>()),
  AdenaLedgerConnector: { openConnected, fromTransport: (value: unknown): unknown => value },
}));

import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import { LedgerError } from 'adena-module';

import type { SignedAiTransaction } from './request-ai-transaction';
import { AiSigningWallet, signAiTransaction } from './sign-ai-transaction';

const FEE = { gasWanted: 700, gasFee: 12_000, rpcUrl: 'https://rpc' };
const NOW = 1_000_000;
const request = { chainId: 'onyx-1', expiresAt: NOW + 60_000, messages: ['message'] } as unknown as TransactionRequest;

describe('signAiTransaction', () => {
  const close = vi.fn(async () => undefined);
  const service = {
    createDocument: vi.fn(async () => ({ sequence: '7' })),
    createTransaction: vi.fn(async () => ({ signed: 'signed', sequence: '8' })),
    createTransactionWithLedger: vi.fn(),
    createHash: (): string => 'hash',
    encodeTransaction: (signed: string): string => `encoded ${signed}`,
    getGnoProvider: (): object => ({ sendTransactionCommit }),
  };
  const sendTransactionCommit = vi.fn(async () => ({}));

  const sign = (type: string, signal = new AbortController().signal): Promise<SignedAiTransaction> => {
    const account = { id: 'a1', type, getAddress: async () => 'g1a' };
    const signing = {
      wallet: { accounts: [account], clone: (): object => ({}) }, currentAccount: account, transactionService: service,
    } as unknown as AiSigningWallet;
    return signAiTransaction(signing, request, 'g1a', FEE, signal);
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.clearAllMocks();
    openConnected.mockReset().mockResolvedValue({ close });
    service.createTransactionWithLedger.mockReset().mockResolvedValue({ signed: 'signed', sequence: '8' });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each(['HD_WALLET', 'LEDGER'])('signs the approved fee and sends exactly that for %s', async (type) => {
    const signed = await sign(type);
    expect(service.createDocument).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type }), 'onyx-1', request.messages, 'g', FEE.gasWanted, FEE.gasFee,
    );
    // The account moved on after the document was made; what counts is what was signed.
    expect(signed.sequence).toBe(8);
    expect(sendTransactionCommit).not.toHaveBeenCalled();
    const maySend = async (): Promise<boolean> => true;
    await signed.broadcast(maySend);
    expect(sendTransactionCommit).toHaveBeenCalledExactlyOnceWith('encoded signed', maySend);
  });

  it('keeps the device until it is released', async () => {
    const { release } = await sign('LEDGER');
    expect(close).not.toHaveBeenCalled();
    await release?.();
    expect(close).toHaveBeenCalledOnce();
  });

  it.each([
    ['UserRejected', 'device_rejected'],
    ['AccountMismatch', 'device_mismatch'],
    ['DataRejected', 'device_unreadable'],
    ['Unknown', 'device_failed'],
  ] as const)('does not ask the device again after %s', async (kind, reason) => {
    service.createTransactionWithLedger.mockRejectedValue(new LedgerError(kind, 'no'));
    await expect(sign('LEDGER')).rejects.toMatchObject({ reason });
    expect(service.createTransactionWithLedger).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });

  it('does not ask the device again when the node fails', async () => {
    service.createTransactionWithLedger.mockRejectedValue(new Error('timeout of 5000ms exceeded'));
    await expect(sign('LEDGER')).rejects.toThrow('timeout of 5000ms exceeded');
    expect(service.createTransactionWithLedger).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });

  it.each(['DeviceLocked', 'AppNotOpen', 'Timeout', 'TransportFailed'] as const)('waits while the device is not ready: %s', async (kind) => {
    service.createTransactionWithLedger.mockRejectedValueOnce(new LedgerError(kind, 'no'));
    const signing = sign('LEDGER');
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(signing).resolves.toMatchObject({ hash: 'hash' });
    expect(close).toHaveBeenCalledOnce();
  });

  it.each([
    ['the user cancels', 'cancelled', 0],
    ['the proposal expires', 'expired', 60_000],
  ])('stops waiting when %s', async (_name, reason, wait) => {
    openConnected.mockResolvedValue(null);
    const controller = new AbortController();
    const result = expect(sign('LEDGER', controller.signal)).rejects.toMatchObject({ reason });
    await vi.advanceTimersByTimeAsync(wait);
    if (reason === 'cancelled') controller.abort();
    await vi.advanceTimersByTimeAsync(1_000);
    await result;
    const tries = openConnected.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(openConnected).toHaveBeenCalledTimes(tries);
    expect(service.createTransactionWithLedger).not.toHaveBeenCalled();
  });
});
