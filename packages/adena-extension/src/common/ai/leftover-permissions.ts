import type { AiSchedule } from './ai-schedule';

/** Whether the record allows that its permission is on chain. A removal is not recorded. */
export const mayLeavePermission = ({ createHash, createCost }: AiSchedule): boolean =>
  // Without a hash it was never approved. A cost of 0 is an approval that was never sent.
  Boolean(createHash) && createCost !== 0;

/** What the user can still do: remove them before a reset or an account removal, or nothing. */
export type LeftoverAdvice = 'reset' | 'removal' | 'none';

export const leftoverPermissionText = (schedules: AiSchedule[], advice: LeftoverAdvice): string | null => {
  if (schedules.length === 0) return null;
  const allowance = schedules.some(({ action }) => action?.kind === 'swap')
    ? ', and what GnoSwap may spend of your tokens,'
    : '';
  const owned = advice === 'removal' ? 'this account’s' : 'your';
  const left = `Permissions of ${owned} AI schedules${allowance} may still be on chain.`;
  if (advice === 'removal') {
    return `${left} Adena can remove them only while it has this account, so remove them on their schedule cards first if you can.`;
  }
  return advice === 'reset'
    ? `${left} After a reset their schedule cards cannot remove them, so remove them there first if you can.`
    : `${left} After a reset their schedule cards cannot remove them.`;
};
