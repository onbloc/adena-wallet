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

// Pauses connection popups for a program after the user rejects or ignores
// one. It is a speed limit, not a boundary: a program that changes its path
// gets a new key.
export class AgentConnectThrottle {
  private readonly pausedUntil = new Map<string, number>();

  constructor(
    private readonly cooldownMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  public check(program: string): void {
    const remainingMs = (this.pausedUntil.get(program) ?? 0) - this.now();
    if (remainingMs > 0) {
      throw new AgentHostRequestError(
        'connect_cooldown',
        `the user recently declined a connection from this program; retry in ${Math.ceil(remainingMs / 1000)} seconds`,
      );
    }
  }

  public pause(program: string): void {
    this.pausedUntil.set(program, this.now() + this.cooldownMs);
  }

  // Runs a popup for program unless it is paused, and pauses it when the
  // user rejects or ignores the popup.
  public async run<T>(program: string, popup: () => Promise<T>): Promise<T> {
    this.check(program);
    try {
      return await popup();
    }
    catch (error) {
      if (isDeclined(error)) {
        this.pause(program);
      }
      throw error;
    }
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
