import type { AiSchedule } from '@common/ai/ai-schedule';
import { GnoProvider } from '@common/provider/gno/gno-provider';
import { ResponseDeliverTx, Tx, uint8ArrayToBase64 } from '@gnolang/tm2-js-client';
import type { WalletService } from '@services/wallet';
import { SessionKeyring } from 'adena-module';
import axios from 'axios';
import type { Mock } from 'vitest';

import { createScheduleChain } from './schedule-chain';

vi.mock('axios');
vi.mock('@common/ai/schedule-run', async importOriginal => ({
  ...(await importOriginal<object>()),
  buildRun: vi.fn(async () => []),
}));
vi.mock('@services/transaction', () => ({
  TransactionService: vi.fn(function TransactionService(): object {
    return {
      createDocument: async (): Promise<object> => ({ sequence: '0' }),
      createHash: (): string => 'hash',
      encodeTransaction: (): string => 'tx',
    };
  }),
}));

const schedule = { chainId: 'onyx-1', rpcUrl: 'https://rpc', fallbackRpcUrl: 'https://fallback' } as AiSchedule;

describe('broadcast of a schedule', () => {
  const post = axios.post as Mock;
  const chain = createScheduleChain({} as WalletService);
  const urls = (): string[] => post.mock.calls.map(([url]) => url as string);
  let maySend: boolean;

  beforeEach(() => {
    maySend = true;
    post.mockReset().mockResolvedValue({ data: { result: { error: null, data: null, log: '', hash: 'AAAA' } } });
  });

  it('goes on to the fallback node while the run may still be sent', async () => {
    post.mockRejectedValueOnce(new Error('Network Error'));
    await chain.broadcast(schedule, 'tx', async () => maySend);
    expect(urls()).toEqual(['https://rpc', 'https://fallback']);
  });

  it('sends nothing to the fallback node when it may not be sent any more after the first one failed', async () => {
    post.mockImplementationOnce(async () => {
      maySend = false;
      throw new Error('Network Error');
    });
    await expect(chain.broadcast(schedule, 'tx', async () => maySend)).rejects.toThrow('may not be sent');
    expect(urls()).toEqual(['https://rpc']);
  });
});

describe('the sessions of an account', () => {
  const chain = createScheduleChain({} as WalletService);

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('lists those of the owner', async () => {
    const list = vi.spyOn(GnoProvider.prototype, 'getSessionAddresses').mockResolvedValue(['g1session']);
    await expect(chain.sessions({ ...schedule, owner: 'g1owner' })).resolves.toEqual(['g1session']);
    expect(list).toHaveBeenCalledWith('g1owner');
  });

  it('does not wait for ever', async () => {
    vi.useFakeTimers();
    vi.spyOn(GnoProvider.prototype, 'getSessionAddresses').mockReturnValue(new Promise(() => undefined));
    const answer = expect(chain.sessions({ ...schedule, owner: 'g1owner' })).rejects.toThrow('in time');
    await vi.advanceTimersByTimeAsync(15_000);
    await answer;
  });
});

describe('signing of a schedule', () => {
  const post = axios.post as Mock;
  const chain = createScheduleChain({} as WalletService);
  const run = { ...schedule, sessionAddress: 'g1session', sessionPublicKey: '02'.repeat(33) };
  const secret = { id: 's1', privateKey: '01'.repeat(32), terms: { owner: 'g1owner', chainId: 'onyx-1' } };

  beforeEach(() => {
    vi.spyOn(GnoProvider.prototype, 'getSession')
      .mockResolvedValue({ BaseSessionAccount: { BaseAccount: { sequence: '0' } } } as never);
    vi.spyOn(SessionKeyring.prototype, 'sign').mockResolvedValue({ signed: Tx.fromPartial({}), signature: [] });
    const simulated = ResponseDeliverTx.encode(ResponseDeliverTx.fromPartial({ gas_used: 1n as never })).finish();
    post.mockReset().mockResolvedValue({ data: { result: { response: { Value: uint8ArrayToBase64(simulated) } } } });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const sign = (maySimulate: () => Promise<boolean>): Promise<unknown> =>
    chain.sign(run, secret as never, { sequence: 0, now: 0, isUnlocked: async () => true, maySimulate });

  it('hands the node the signed run to simulate while it may', async () => {
    await expect(sign(async () => true)).resolves.toMatchObject({ hash: expect.any(String) });
    expect(post).toHaveBeenCalledOnce();
  });

  it('keeps the signed run from the node once it may not', async () => {
    await expect(sign(async () => false)).rejects.toThrow('may not be sent');
    expect(post).not.toHaveBeenCalled();
  });

  it('asks again before the fallback node', async () => {
    let may = true;
    post.mockImplementationOnce(async () => {
      may = false;
      throw new Error('Network Error');
    });
    await expect(sign(async () => may)).rejects.toThrow('may not be sent');
    expect(post).toHaveBeenCalledOnce();
  });
});
