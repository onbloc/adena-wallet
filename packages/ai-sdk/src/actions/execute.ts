import {
  ActionContext,
  ActionDefinition,
  actionDefinitions,
  ActionName,
  ActionResult,
  isActionName,
  WalletActionHandlers,
} from './registry';

export interface ActionRequest {
  name: string;
  version: number;
  params: unknown;
}

export type ActionRejection = 'unknown_action' | 'unsupported_version' | 'not_supported_by_wallet';

export class ActionRejectedError extends Error {
  public readonly reason: ActionRejection;

  constructor(reason: ActionRejection) {
    super(`Wallet action rejected: ${reason}`);
    this.name = 'ActionRejectedError';
    this.reason = reason;
  }
}

/**
 * The single way to run a wallet function. Call it only for a user's click, or
 * for a setting the user made in the wallet; never because a stream arrived.
 */
export const executeAction = async <Name extends ActionName>(
  handlers: WalletActionHandlers,
  request: ActionRequest & { name: Name | string },
  context: ActionContext,
): Promise<ActionResult<Name>> => {
  const { name, version, params } = request;
  if (!isActionName(name)) throw new ActionRejectedError('unknown_action');
  const definition: ActionDefinition<string, unknown, unknown>
    = actionDefinitions[name] as unknown as ActionDefinition<string, unknown, unknown>;
  if (definition.version !== version) throw new ActionRejectedError('unsupported_version');
  const handler = Object.prototype.hasOwnProperty.call(handlers, name)
    ? handlers[name] as ((params: unknown, context: ActionContext) => Promise<unknown>) | undefined
    : undefined;
  if (!handler) throw new ActionRejectedError('not_supported_by_wallet');

  const parsed = definition.parse(params);
  definition.check(parsed, context);
  return await handler(parsed, context) as ActionResult<Name>;
};
