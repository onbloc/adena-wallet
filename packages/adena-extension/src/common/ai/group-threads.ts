import type { ChatThread } from '@adena-wallet/ai-sdk';
import dayjs from 'dayjs';

export interface ThreadGroup {
  title: string;
  threads: ChatThread[];
}

/** Groups newest-first threads by local day. */
export const groupThreadsByDay = (threads: readonly ChatThread[], now: number): ThreadGroup[] => {
  const today = dayjs(now).startOf('day');
  const groups: ThreadGroup[] = [];
  for (const thread of threads) {
    const day = dayjs(thread.updatedAt).startOf('day');
    const age = today.diff(day, 'day');
    const title = age <= 0 ? 'Today' : age === 1 ? 'Yesterday' : day.format('MMM D, YYYY');
    const last = groups[groups.length - 1];
    if (last?.title === title) last.threads.push(thread);
    else groups.push({ title, threads: [thread] });
  }
  return groups;
};
