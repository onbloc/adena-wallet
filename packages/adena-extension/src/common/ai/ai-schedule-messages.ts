import type { ScheduleDraft } from '@adena-wallet/ai-sdk';

import type { AiSchedule, AiScheduleRunLimits } from './ai-schedule';

// From Adena's own pages to its background, like the other AI messages.
export const AI_SCHEDULE_PREPARE = 'ADENA_AI_SCHEDULE_PREPARE';
export const AI_SCHEDULE_APPROVE = 'ADENA_AI_SCHEDULE_APPROVE';
export const AI_SCHEDULE_DISCARD = 'ADENA_AI_SCHEDULE_DISCARD';
export const AI_SCHEDULE_STOP = 'ADENA_AI_SCHEDULE_STOP';
/** The approved transaction was never broadcast. */
export const AI_SCHEDULE_UNSENT = 'ADENA_AI_SCHEDULE_UNSENT';
/** Asks the background to look at the schedules now. */
export const AI_SCHEDULE_TICK = 'ADENA_AI_SCHEDULE_TICK';

export type AiScheduleMessage
  = | { type: typeof AI_SCHEDULE_PREPARE; draft: ScheduleDraft; limits: AiScheduleRunLimits }
    | { type: typeof AI_SCHEDULE_APPROVE; id: string; sessionAddress: string; hash: string; allowances: string[]; createCost: number; createSequence: number }
    | { type: typeof AI_SCHEDULE_DISCARD; id: string; sessionAddress: string }
    | { type: typeof AI_SCHEDULE_STOP; id: string }
    | { type: typeof AI_SCHEDULE_UNSENT; id: string; hash: string }
    | { type: typeof AI_SCHEDULE_TICK };

export type AiScheduleRefusal
  = 'wallet_locked' | 'disabled' | 'limit' | 'expired' | 'already_started' | 'too_many' | 'unsupported' | 'failed';

export type AiSchedulePrepareReply
  = { ok: true; schedule: AiSchedule } | { ok: false; reason: AiScheduleRefusal };
