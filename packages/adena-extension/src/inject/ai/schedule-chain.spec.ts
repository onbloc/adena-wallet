import type { AiSchedule } from '@common/ai/ai-schedule';
import type { WalletService } from '@services/wallet';
import axios from 'axios';
import type { Mock } from 'vitest';

import { createScheduleChain } from './schedule-chain';

vi.mock('axios');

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
