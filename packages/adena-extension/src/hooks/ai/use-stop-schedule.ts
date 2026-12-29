import type { AiSchedule } from '@common/ai/ai-schedule';
import { stopSchedule } from '@common/ai/start-ai-schedule';
import { useState } from 'react';

export interface ScheduleStop {
  stopping: boolean;
  /** It may still run. */
  failed: boolean;
  stop: (schedule: AiSchedule) => void;
  /** For a stop that was not asked for here. */
  fail: () => void;
}

export const useStopSchedule = (): ScheduleStop => {
  const [stopping, setStopping] = useState(false);
  const [failed, setFailed] = useState(false);

  const stop = async (schedule: AiSchedule): Promise<void> => {
    setStopping(true);
    setFailed(false);
    try {
      setFailed(!(await stopSchedule(schedule)));
    }
    finally {
      setStopping(false);
    }
  };

  return {
    stopping,
    failed,
    stop: (schedule) => {
      stop(schedule).catch(console.warn);
    },
    fail: () => setFailed(true),
  };
};
