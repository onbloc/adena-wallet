import { MemoryProvider } from '@common/provider/memory/memory-provider';
import { withSessionLock } from '@common/utils/password-lock';

import { clearInMemoryKey } from './commands/encrypt';
import { clearSessionStorageKeepingSettledPopups } from './settled-result-popups';

/** What the auto-lock alarm does to lock the wallet. */
export const lockOnIdle = (inMemoryProvider: MemoryProvider): Promise<void> =>
  withSessionLock(async () => {
    await clearSessionStorageKeepingSettledPopups();
    await clearInMemoryKey(inMemoryProvider);
  });
