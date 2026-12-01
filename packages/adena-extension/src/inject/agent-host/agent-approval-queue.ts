import { AgentHostRequestError } from './agent-host-protocol';

// Runs agent approvals one at a time, so an agent request never replaces a
// popup the user is looking at. Waiting entries can be aborted.
export class AgentApprovalQueue {
  private tail: Promise<void> = Promise.resolve();

  private size = 0;

  constructor(private readonly maxSize: number) {}

  public run<T>(task: () => Promise<T>, signal: AbortSignal): Promise<T> {
    if (this.size >= this.maxSize) {
      return Promise.reject(
        new AgentHostRequestError(
          'approval_pending',
          'too many agent requests are waiting for approval in Adena; retry later',
        ),
      );
    }
    this.size += 1;

    const result = this.tail.then(() => {
      if (signal.aborted) {
        throw new AgentHostRequestError('cancelled', 'the agent cancelled the request');
      }
      return task();
    });
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );

    return result.finally(() => {
      this.size -= 1;
    });
  }
}

// Why a request was aborted: only an agent's own cancel can mean the user
// ignored its popup.
export const AGENT_CANCELLED = 'agent_cancelled';
export const HOST_DISCONNECTED = 'host_disconnected';

// A cancel that arrives while the approval popup is open: the agent gave up
// waiting, so the user ignored the popup.
export class PopupAbandonedError extends AgentHostRequestError {
  constructor() {
    super('cancelled', 'the agent cancelled the request');
  }
}

const isDeclined = (error: unknown): boolean =>
  error instanceof PopupAbandonedError
  || (error instanceof AgentHostRequestError
    && (error.code === 'rejected' || error.code === 'approval_timeout'));

// Pauses connection popups after the user rejects or ignores one: that agent
// (program and name) for a cooldown, and the whole program once it has been
// declined repeatedly, so renaming the agent does not get past it. It is a
// speed limit, not a boundary: a program that changes its path gets new keys.
export class AgentConnectThrottle {
  // Agents and programs are paused in separate maps, so a program path that
  // ends like "<other program> <name>" cannot pause another agent.
  private readonly agentPausedUntil = new Map<string, number>();

  private readonly programPausedUntil = new Map<string, number>();

  private readonly declines = new Map<string, number[]>();

  constructor(
    private readonly cooldownMs: number,
    private readonly now: () => number = Date.now,
    private readonly programDeclines = 3,
    private readonly programWindowMs = 10 * 60 * 1000,
  ) {}

  public check(agent: string, program: string = agent): void {
    const remainingMs = Math.max(
      (this.agentPausedUntil.get(agent) ?? 0) - this.now(),
      (this.programPausedUntil.get(program) ?? 0) - this.now(),
    );
    if (remainingMs > 0) {
      throw new AgentHostRequestError(
        'connect_cooldown',
        `the user recently declined a connection from this program; retry in ${Math.ceil(remainingMs / 1000)} seconds`,
      );
    }
  }

  public pause(agent: string, program: string = agent): void {
    const now = this.now();
    this.agentPausedUntil.set(agent, now + this.cooldownMs);

    const recent = (this.declines.get(program) ?? []).filter(at => now - at < this.programWindowMs);
    recent.push(now);
    this.declines.set(program, recent);
    if (recent.length >= this.programDeclines) {
      this.programPausedUntil.set(program, now + this.cooldownMs);
    }
    this.forgetExpired(now);
  }

  // Runs a popup unless the agent or its program is paused, and pauses them
  // when the user rejects or ignores the popup.
  public async run<T>(agent: string, program: string, popup: () => Promise<T>): Promise<T> {
    this.check(agent, program);
    try {
      return await popup();
    }
    catch (error) {
      if (isDeclined(error)) {
        this.pause(agent, program);
      }
      throw error;
    }
  }

  private forgetExpired(now: number): void {
    for (const paused of [this.agentPausedUntil, this.programPausedUntil]) {
      paused.forEach((until, key) => until <= now && paused.delete(key));
    }
    this.declines.forEach((times, key) =>
      times.every(at => now - at >= this.programWindowMs) && this.declines.delete(key),
    );
  }
}

// Tracks a cancellation signal per host request id from the moment the request
// arrives, so a cancel or a closed channel also stops a request that is still
// preparing (checking the wallet, pricing gas) before its popup is queued.
export class AgentRequestRegistry {
  private readonly controllers = new Map<string, AbortController>();

  public begin(requestId: string): AbortSignal {
    this.controllers.get(requestId)?.abort();
    const controller = new AbortController();
    this.controllers.set(requestId, controller);
    return controller.signal;
  }

  public end(requestId: string, signal: AbortSignal): void {
    if (this.controllers.get(requestId)?.signal === signal) {
      this.controllers.delete(requestId);
    }
  }

  // The agent gave up on this request.
  public cancel(requestId: string): void {
    this.controllers.get(requestId)?.abort(AGENT_CANCELLED);
  }

  // The host went away or agents were turned off; no agent decided anything.
  public cancelAll(): void {
    this.controllers.forEach(controller => controller.abort(HOST_DISCONNECTED));
    this.controllers.clear();
  }
}

export const throwIfCancelled = (signal: AbortSignal): void => {
  if (signal.aborted) {
    throw new AgentHostRequestError('cancelled', 'the agent cancelled the request');
  }
};
