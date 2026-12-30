import { CardParser } from './parser';

const REASONS = ['timeout', 'upstream_error', 'stale'] as const;

/** Sent in place of a proposal: the node could not simulate it, so there is nothing to sign. */
export interface VerificationStoppedCard {
  kind: 'verification_stopped';
  /** Null for a reason this version does not know. */
  reason: (typeof REASONS)[number] | null;
  /** The proposal was exactly one transfer of a coin or a token. */
  transfer: boolean;
}

export const parseVerificationStopped: CardParser<VerificationStoppedCard> = (artifact, { owner }) =>
  artifact.account === owner
    ? {
        kind: 'verification_stopped',
        reason: REASONS.find(reason => reason === artifact.reason) ?? null,
        transfer: artifact.transfer === true,
      }
    : null;
