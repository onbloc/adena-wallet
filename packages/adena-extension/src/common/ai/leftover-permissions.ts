import type { AiSchedule } from './ai-schedule';

/** Whether the record allows that its permission is on chain. A removal is not recorded. */
export const mayLeavePermission = ({ createHash, createCost }: AiSchedule): boolean =>
  // Without a hash it was never approved. A cost of 0 is an approval that was never sent.
  Boolean(createHash) && createCost !== 0;

/** What the user can still do: remove them before a reset or an account removal, or nothing. */
export type LeftoverAdvice = 'reset' | 'removal' | 'none';

const ALLOWANCE = ', and what GnoSwap may spend of your tokens,';

const ADVICE: Record<LeftoverAdvice, string> = {
  removal: 'Adena can remove them only while it has this account, so remove them on their schedule cards first if you can.',
  reset: 'After a reset their schedule cards cannot remove them, so remove them there first if you can.',
  none: 'After a reset their schedule cards cannot remove them.',
};

export const leftoverPermissionText = (schedules: AiSchedule[], advice: LeftoverAdvice): string | null => {
  if (schedules.length === 0) return null;
  const allowance = schedules.some(({ action }) => action?.kind === 'swap') ? ALLOWANCE : '';
  const owned = advice === 'removal' ? 'this account’s' : 'your';
  return `Permissions of ${owned} AI schedules${allowance} may still be on chain. ${ADVICE[advice]}`;
};

/** While the records are not read, so it is not known whether there was any schedule. */
export const unreadLeftoverText = (advice: LeftoverAdvice): string => {
  const who = advice === 'removal' ? 'this account' : 'you';
  return `If ${who} used AI schedules, their permissions${ALLOWANCE} may still be on chain. ${ADVICE[advice]}`;
};
