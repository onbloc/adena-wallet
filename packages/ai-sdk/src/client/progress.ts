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

/** Decides when the steps of a run stop being shown; the service sends no event for it. */
export class ProgressTracker {
  private shown = false;
  private steps: ProgressStep[] = [];
  // The longest text seen of each answer: a state can leave out one that is still streaming.
  private readonly seen = new Map<string, number>();

  /** Returns the steps to show, or null when the event has none. */
  public apply(data: unknown, messages: readonly ChatMessage[]): ProgressStep[] | null {
    const steps = readProgress(data);
    if (!steps) return null;
    this.steps = steps;
    this.shown = steps.length > 0;
    this.observe(messages);
    return steps;
  }

  /** Whether the answer went on since the last steps. States of earlier answers do not count. */
  public isAnswered(messages: readonly ChatMessage[]): boolean {
    const wentOn = this.observe(messages);
    return this.shown && wentOn;
  }

  /** Hides the steps while the connection is lost. Returns whether they were shown. */
  public suspend(): boolean {
    const { shown } = this;
    this.shown = false;
    return shown;
  }

  /** The steps `suspend` hid, or null when there are none. */
  public resume(): ProgressStep[] | null {
    if (this.shown || this.steps.length === 0) return null;
    this.shown = true;
    return this.steps;
  }

  /** Drops the steps. Returns whether they were shown until now. */
  public end(): boolean {
    this.steps = [];
    return this.suspend();
  }

  /** The run starts over, and so does its answer. */
  public restart(): boolean {
    this.seen.clear();
    return this.end();
  }

  // Whether an answer to the last message appeared or became longer.
  private observe(messages: readonly ChatMessage[]): boolean {
    const question = messages.map(({ kind }) => kind).lastIndexOf('user');
    let wentOn = false;
    for (const message of messages.slice(question + 1)) {
      if (message.kind !== 'assistant' || message.text.length <= (this.seen.get(message.id) ?? 0)) continue;
      this.seen.set(message.id, message.text.length);
      wentOn = true;
    }
    return wentOn;
  }
}
