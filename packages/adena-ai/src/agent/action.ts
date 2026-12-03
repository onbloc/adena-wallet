import type { SwapRequest } from './swapIntent';
import type { PreparedTransaction, TransactionSimulation, WalletOperationOptions } from './wallet/port';

/**
 * A transfer, approval or contract call the agent built: the user's words and the contract's signature
 * settle every value. `summary.type` says which; `tx` is the unsigned transaction to show in a card and
 * sign.
 */
export type TransactionAction = PreparedTransaction & {
  kind: 'transaction';
  /** What a dry run of `tx` showed, when the wallet can run one. */
  simulation?: TransactionSimulation;
};

/**
 * A request for a component the host already has (its swap screen). What the words settle is only
 * the request; the data the rest needs (a route, a quote) lives outside the sentence, so the host
 * builds the transaction itself. `component` says which screen; more can be added without changing
 * the rest.
 */
export type HandoffAction = {
  kind: 'handoff';
  component: 'swap';
  /** The exchange the host's screen is for; named in the replies. */
  provider: string;
  request: SwapRequest;
};

/**
 * What the agent hands the host to act on, always in this one shape: a transaction to sign, or a
 * request for one of the host's own components. Nothing here is signed or sent.
 */
export type AgentAction = TransactionAction | HandoffAction;

/**
 * Receives an action only while the run is active. A callback already invoked cannot be retracted;
 * use the signal to cancel any asynchronous host work when the run stops.
 */
export type ActionHandler = (action: AgentAction, options: WalletOperationOptions) => void | Promise<void>;
