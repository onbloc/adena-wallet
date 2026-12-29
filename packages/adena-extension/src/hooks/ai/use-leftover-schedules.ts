import type { AiSchedule } from '@common/ai/ai-schedule';
import { readSchedules } from '@common/ai/ai-schedule-store';
import { mayLeavePermission } from '@common/ai/leftover-permissions';
import { aiAddresses } from '@common/ai/prune-ai-consents';
import type { Account, Wallet } from 'adena-module';
import { useEffect, useState } from 'react';

/**
 * Undefined while being read. Read once and not watched: a reset deletes the records
 * while its screen still tells about them.
 */
export const useLeftoverSchedules = (): AiSchedule[] | undefined => {
  const [schedules, setSchedules] = useState<AiSchedule[]>();
  useEffect(() => {
    readSchedules()
      .then(all => setSchedules(all.filter(mayLeavePermission)))
      .catch((error) => {
        console.warn(error);
        setSchedules([]);
      });
  }, []);
  return schedules;
};

/**
 * The address of `account` when no other account of the wallet can sign its removals.
 * Undefined while being looked up.
 */
export const useAddressLosingSigner = (
  wallet: Wallet | null,
  account: Account | null,
): string | null | undefined => {
  const [found, setFound] = useState<{ account: Account; address: string | null }>();
  useEffect(() => {
    if (!wallet || !account) return;
    let isCurrent = true;
    // Owners are Gno addresses. Only accounts that can use the AI count, as for its consent.
    const read = async (): Promise<string | null> => {
      const [own] = await aiAddresses([account], 'g');
      const kept = await aiAddresses(wallet.accounts.filter(item => item.id !== account.id), 'g');
      return own && !kept.includes(own) ? own : null;
    };
    read()
      .catch((error) => {
        console.warn(error);
        return null;
      })
      .then(address => isCurrent && setFound({ account, address }));
    return (): void => {
      isCurrent = false;
    };
  }, [wallet, account]);
  if (!wallet || !account) return null;
  // Not the one worked out for an account shown before.
  return found?.account === account ? found.address : undefined;
};

/**
 * A click made before the lookup is over is held back once, to say what it may find.
 * `notice` is undefined until then. The buttons stay enabled and nothing is waited for.
 */
export const useWarningBeforeRead = (
  notice: string | null | undefined,
  unreadText: string,
  isRetry: boolean,
): { text: string | null; holdsBack: (clickCount: number) => boolean } => {
  const [isWarned, setIsWarned] = useState(false);
  const holdsBack = (clickCount: number): boolean => {
    if (isRetry) return false;
    // The rest of a double click comes before the text can have been read.
    if (isWarned) return clickCount > 1;
    if (notice !== undefined) return false;
    setIsWarned(true);
    return true;
  };
  return { text: notice === undefined ? (isWarned ? unreadText : null) : notice, holdsBack };
};
