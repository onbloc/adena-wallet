import { asRecord, isLabel } from '../guards';
import { ChatMessage } from './messages';

const STATUSES = ['pending', 'active', 'done', 'failed', 'skipped'] as const;

/** `skipped`: the check did not run, so nothing was verified. */
export type ProgressStatus = typeof STATUSES[number];

export interface ProgressStep {
  /** A later service may send ids this package does not know; show the title. */
  id: string;
  /** In the language of the request's locale. */
  title: string;
  status: ProgressStatus;
}

const MAX_STEPS = 20;

/** Reads a `custom` event. Null when it is not a valid list of steps. */
export const readProgress = (data: unknown): ProgressStep[] | null => {
  const progress = asRecord(data);
  if (progress?.kind !== 'progress' || !Array.isArray(progress.steps) || progress.steps.length > MAX_STEPS) return null;
  const steps: ProgressStep[] = [];
  for (const input of progress.steps) {
    const { id, title, status: value } = asRecord(input) ?? {};
    const status = STATUSES.find(known => known === value);
    if (!isLabel(id) || !isLabel(title) || !status) return null;
    steps.push({ id, title, status });
  }
  return steps;
};

const answerText = (messages: readonly ChatMessage[]): string => {
  const question = messages.map(({ kind }) => kind).lastIndexOf('user');
  return messages.slice(question + 1).map(message => (message.kind === 'assistant' ? message.text : '')).join('');
};

/** Decides when the steps of a run stop being shown; the service sends no event for it. */
export class ProgressTracker {
  private shown = false;
  private answer = '';

  /** Returns the steps to show, or null when the event has none. */
  public apply(data: unknown, messages: readonly ChatMessage[]): ProgressStep[] | null {
    const steps = readProgress(data);
    if (!steps) return null;
    this.shown = steps.length > 0;
    this.answer = answerText(messages);
    return steps;
  }

  /** Whether the answer went on since the last steps. States of earlier answers do not count. */
  public isAnswered(messages: readonly ChatMessage[]): boolean {
    return this.shown && answerText(messages) !== this.answer;
  }

  /** Returns whether steps were shown until now. */
  public end(): boolean {
    const { shown } = this;
    this.shown = false;
    return shown;
  }
}
