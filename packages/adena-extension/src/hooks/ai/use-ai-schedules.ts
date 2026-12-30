import type { AiSchedule } from '@common/ai/ai-schedule';
import { readSchedules, watchSchedules } from '@common/ai/ai-schedule-store';
import { useEffect, useState } from 'react';

/** Every schedule of this device. Undefined until read, null when it could not be. */
export const useAiSchedules = (): AiSchedule[] | null | undefined => {
  const [schedules, setSchedules] = useState<AiSchedule[] | null>();
  useEffect(() => {
    let current = 0;
    const load = (): void => {
      const read = ++current;
      readSchedules()
        .catch(() => null)
        .then(value => read === current && setSchedules(value));
    };
    const unwatch = watchSchedules(load);
    load();
    return (): void => {
      current = -1;
      unwatch();
    };
  }, []);
  return schedules;
};
