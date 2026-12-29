import type { AiSchedule } from '@common/ai/ai-schedule';
import { stopSchedule } from '@common/ai/start-ai-schedule';
import { useRef, useState } from 'react';

export interface ScheduleStop {
  stopping: boolean;
  /** It may still run. */
  failed: boolean;
  /** A call made while one is under way waits for that one. */
  stop: (schedule: AiSchedule) => Promise<void>;
}

export const useStopSchedule = (): ScheduleStop => {
  const [stopping, setStopping] = useState(false);
  const [failed, setFailed] = useState(false);
  const pendingRef = useRef<Promise<void> | null>(null);

  const run = async (schedule: AiSchedule): Promise<void> => {
    setStopping(true);
    setFailed(false);
    try {
      setFailed(!(await stopSchedule(schedule)));
    }
    finally {
      pendingRef.current = null;
      setStopping(false);
    }
  };

  return {
    stopping,
    failed,
    stop: schedule => (pendingRef.current ??= run(schedule)),
  };
};
