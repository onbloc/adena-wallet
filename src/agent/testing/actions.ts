import type { AgentAction, TransactionAction } from '../action';

/** The action as a transaction; a hand-off here is a test that expected something else. */
export function transactionOf(action: AgentAction): TransactionAction {
  if (action.kind !== 'transaction') throw new Error(`Expected a transaction action, got a ${action.component} hand-off.`);
  return action;
}
