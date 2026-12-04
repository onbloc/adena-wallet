// Public API of agent: an LLM, a harness and a wallet wired into one assistant.
export { AIAgent } from './agent';
export type { AIAgentOptions, AgentRunOptions, AgentSettings, TurnDiagnostic } from './agent';
export { checkRealmAction } from './realmDiscovery';
export type { RealmActionCheck } from './realmDiscovery';
export { createRealmCatalog } from './realmCatalog';
export type { RealmAction, RealmActionParam, RealmCatalog } from './realmCatalog';
export type { SwapOptions, SwapRequest } from './swapIntent';
export type { Capability, Localized } from './capabilities';
// The router on its own, for harnesses that pin its behavior (`make router`).
export { classifyRequest } from './requestIntent';
export type { RequestIntent } from './requestIntent';
export { AgentError } from './errors';
export type { AgentErrorCode } from './errors';
export { formatBalance } from './balanceOperation';
export type { BalanceAdapter, BalanceAsset, BalanceRead, BalanceRequest, BalanceResult, BalanceScope } from './balanceOperation';
export {
  ToolName,
  TransactionType,
  WalletErrorCode,
  WalletStatus,
} from './wallet/constants';
export { fromBaseUnits, normalizeDecimal, toBaseUnits } from './wallet/amount';
export { WalletError } from './wallet/port';
export type { ActionHandler, AgentAction, HandoffAction, TransactionAction } from './action';
export type {
  Allowance,
  AllowanceParams,
  AllowanceSummary,
  Contact,
  PreparedTransaction,
  RealmCallArgument,
  RealmCallParams,
  RealmCallSummary,
  SimulationResult,
  TransactionSimulation,
  TransferParams,
  TransferSummary,
  WalletOperationOptions,
  WalletSdk,
} from './wallet/port';
