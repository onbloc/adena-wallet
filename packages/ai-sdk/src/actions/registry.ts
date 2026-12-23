import { WalletIdentity } from '../identity';
import {
  assertTransactionRequestUsable,
  parseTransactionRequest,
  TransactionRequest,
} from '../proposal/transaction';

export interface ActionContext {
  identity: WalletIdentity;
  now: number;
  /** The chat the user clicked in, so the wallet can report the outcome to it. */
  threadId?: string;
}

export type ActionRisk = 'navigate' | 'sign';

export interface ActionDefinition<Name extends string, Params, Result> {
  name: Name;
  version: number;
  risk: ActionRisk;
  /** Throws on anything the definition does not name. */
  parse(input: unknown): Params;
  /** Throws when the request may not run for this account now. */
  check(params: Params, context: ActionContext): void;
  /** Type only. */
  readonly result?: Result;
}

const defineAction = <Params, Result>() =>
  <Name extends string>(
    definition: ActionDefinition<Name, Params, Result>,
  ): ActionDefinition<Name, Params, Result> => definition;

/** The outcome of the transaction itself is read from the wallet's activity records. */
export interface RequestTransactionResult {
  status: 'started' | 'already_started';
}

/** Every wallet function the AI may request. Nothing outside this list can run. */
export const actionDefinitions = {
  requestTransaction: defineAction<TransactionRequest, RequestTransactionResult>()({
    name: 'requestTransaction',
    version: 1,
    risk: 'sign',
    parse: parseTransactionRequest,
    check: (request, { identity, now }) => assertTransactionRequestUsable(request, identity, now),
  }),
} as const;

export type ActionName = keyof typeof actionDefinitions;

export type ActionParams<Name extends ActionName>
  = (typeof actionDefinitions)[Name] extends ActionDefinition<string, infer Params, unknown> ? Params : never;

export type ActionResult<Name extends ActionName>
  = NonNullable<(typeof actionDefinitions)[Name]['result']>;

export type WalletActionHandlers = {
  [Name in ActionName]?: (
    params: ActionParams<Name>,
    context: ActionContext,
  ) => Promise<ActionResult<Name>>;
};

export const isActionName = (name: unknown): name is ActionName =>
  typeof name === 'string' && Object.prototype.hasOwnProperty.call(actionDefinitions, name);
