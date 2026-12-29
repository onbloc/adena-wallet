import { aiUnsupportedReason } from '@common/ai/ai-config';
import type { AiSchedule } from '@common/ai/ai-schedule';
import { readSchedules } from '@common/ai/ai-schedule-store';
import { mayLeavePermission } from '@common/ai/leftover-permissions';
import type { Account, Wallet } from 'adena-module';
import { useEffect, useState } from 'react';

/** Read once and not watched: a reset deletes the records while its screen still tells about them. */
export const useLeftoverSchedules = (): AiSchedule[] => {
  const [schedules, setSchedules] = useState<AiSchedule[]>([]);
  useEffect(() => {
    readSchedules()
      .then(all => setSchedules(all.filter(mayLeavePermission)))
      .catch(console.warn);
  }, []);
  return schedules;
};

/** The address of `account` when no other account of the wallet can sign its removals. */
export const useAddressLosingSigner = (wallet: Wallet | null, account: Account | null): string | null => {
  const [found, setFound] = useState<{ account: Account; address: string | null }>();
  useEffect(() => {
    if (!wallet || !account) return;
    let isCurrent = true;
    const read = async (): Promise<string | null> => {
      if (aiUnsupportedReason(account)) return null;
      const others = wallet.accounts.filter(item => item.id !== account.id && !aiUnsupportedReason(item));
      const [own, ...kept] = await Promise.all([account, ...others].map(item => item.getAddress('g')));
      return kept.includes(own) ? null : own;
    };
    read()
      .then(address => isCurrent && setFound({ account, address }))
      .catch(console.warn);
    return (): void => {
      isCurrent = false;
    };
  }, [wallet, account]);
  // Not the one worked out for an account shown before.
  return found && found.account === account ? found.address : null;
};
