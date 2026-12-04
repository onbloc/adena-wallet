import { ToolChoiceViolationError, type ModelMessage } from 'ai';
import { balanceShareEvidence, exactAmountEvidence, fractionEvidence, pairedDecimalAmount } from './amountEvidence';
import { preparationEvidence } from './preparationEvidence';
import { createAiSdkRun } from './aiSdkBridge';
import { guardAnswer, withoutToolData } from './answerGuard';
import { balanceRequestSchema, balanceResultSchema, balanceToolDefinition, getBalance as readBalance } from './balanceOperation';
import type { BalanceAdapter, BalanceRequest, BalanceResult } from './balanceOperation';
import { describeToolRecord } from './toolRecord';
import { buildWalletPrompt } from './prompts';
import { realmEvidence } from './realmEvidence';
import type { RealmEvidence } from './realmEvidence';
import { askWhichRecipient, CLASSIFIER_PROMPT, classifyRequest, proposePreparation, proposeRealmArguments, selectLookupTools, verifyLookupTools, type LookupToolSelection, type PreparationPlanning, type PreparationProposal, type RealmArgumentsPlanning, type RequestIntent } from './requestIntent';
import { argumentMentioned, canonicalArgument, choiceMentioned, functionMentioned, mentionedChoices, namedFunctions, parseCrossingFunction, realmInfoSchema, realmPaths, resolveChoice } from './realmCall';
import { MAX_CHAIN_STEPS, type RealmAction, type RealmCatalog } from './realmCatalog';
import {
  askWhichRealmAction, checkRealmAction, MAX_REALM_REQUEST_LENGTH, noRealmActionFound, parameterList, readRealmReply, realmActionChanged,
  keywordEvidence, realmActionDeclined, realmActionFits, realmActionUnclear, realmActionUnverified, renderNextStep, renderRealmProposal, selectRealmActions, trimRealmIndex,
  type PendingRealm, type RealmTarget,
} from './realmDiscovery';
import { ToolName } from './wallet/constants';
import type { ActionHandler } from './action';
import type { Contact, RealmCallArgument, WalletSdk } from './wallet/port';
import { fromBaseUnits } from './wallet/amount';
import { KOREAN_PARTICLE } from './koreanParticle';
import { planSwap, renderSwapHandoff, swapQuestion, swapUnavailable, type SwapOptions } from './swapIntent';
import { capabilitiesOf, capabilitiesQuestion, renderCapabilities, type Capability } from './capabilities';
import { AgentError, isAgentError, type AgentErrorCode } from './errors';
import { bareConfirmation, languageNote, localized } from './localized';
import { createWalletTools } from './wallet/tools';
import type { Budget, Decision, Harness, HarnessRun, WalletTool } from '../harness/core';
import { GNO_MAINNET_CHAIN, isValidGnoAddress } from '../harness/mcp';
import { onblocBalanceAdapter } from './onblocBalanceAdapter';
import {
  applyToolEvent,
  canRememberTurn,
  CHAT_PROMPT_MAX_LENGTH,
  createChatSession,
  DEFAULT_GENERATE_SETTINGS,
  estimateContextInput,
  GenerateEventType,
  type CallRecord,
  type ChatSession,
  type GenerateEvent,
  type GenerateSettings,
  type LLM,
  type LLMGenerateOptions,
  type ToolLoop,
} from '../llm/core';

async function loadContacts(wallet: WalletSdk, signal: AbortSignal): Promise<Contact[]> {
  signal.throwIfAborted();
  if (!wallet.getContacts) return [];
  let cancel!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
  });
  try {
    const contacts = await Promise.race([
      cancelled,
      Promise.resolve().then(() => {
        signal.throwIfAborted();
        return wallet.getContacts?.({ signal }) ?? [];
      }),
    ]);
    signal.throwIfAborted();
    return contacts;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

export type AIAgentOptions = {
  llm: LLM;
  harness: Harness;
  /** The conversation to continue, e.g. restored with `createChatSession(saved)`; a new one by default. */
  session?: ChatSession;
  chainId?: string;
  balanceAdapter?: BalanceAdapter;
  /**
   * The realm functions the assistant may propose when a request names no realm (the allow-list).
   * A proposal is verified against the indexed signature and needs the user's confirmation before
   * the usual call preparation runs; it applies only when the run sets `allowRealmCalls`.
   */
  realmCatalog?: RealmCatalog;
  /** The token symbols the wallet can prepare; unknown symbols require clarification. */
  tokenSymbols?: readonly string[];
  /**
   * Words a user may write for a token, read as its symbol before anything is checked ("그노트" for
   * GNOT); added to the built-in `{ 그노트: 'GNOT' }`. The table is the host's, never the model's:
   * the model still may not put one symbol for another.
   */
  tokenAliases?: Readonly<Record<string, string>>;
  /**
   * Limits harness execution: 5 model steps, 4 tool dispatches, twice the context in tokens,
   * and 300000 ms by default. Dispatches include wallet preparations. Routing, planning and
   * tool-free answers are separate; timeoutMs bounds the entire turn.
   */
  budget?: Partial<Budget>;
} & (
  | { wallet?: undefined; swap?: undefined; onAction?: undefined }
  | {
    /** Gets every action the agent hands over: a transaction to sign, or a request for one of the host's own screens. */
    onAction: ActionHandler;
    /** Builds transfers, approvals and realm calls; without it none is prepared. */
    wallet?: WalletSdk;
    /**
     * Hands a token swap the user asks for to the host's swap screen as a `handoff` action, which quotes
     * and signs; the agent never prepares or sends a swap. Without it a swap request is declined as before.
     */
    swap?: SwapOptions;
  }
);
type ClarificationSlot = 'recipient' | 'asset' | 'amount';
// `assetWord` is what the user wrote for a token the wallet does not know: the reply that names the symbol stands in for it.
type PendingClarification = { text: string; slot?: ClarificationSlot; assetWord?: string };
type BalanceReferent = {
  request: Extract<BalanceRequest, { kind: 'one' }>['asset'];
  kind: 'native' | 'token';
  assetId: string;
  decimals: number;
};
function clarificationSlot(question: string): ClarificationSlot | undefined {
  const slots: ClarificationSlot[] = [];
  if (/\b(?:who|recipient|receiver|spender)\b|받는\s*사람|누구/iu.test(question)) slots.push('recipient');
  if (/\b(?:asset|token|symbol)\b|자산|토큰|심볼/iu.test(question)) slots.push('asset');
  if (/\b(?:amount|quantity|how much|how many)\b|수량|금액|얼마/iu.test(question)) slots.push('amount');
  return slots.length === 1 ? slots[0] : undefined;
}
type PendingPreparation = {
  proposal: Exclude<PreparationProposal, { operation: 'clarification' }>;
  /** The exact IDs a reply may pick from; empty when the pending state is an amount fix. */
  candidateIds: string[];
  /** The wallet refused the amount: the next reply that is a bare number replaces it. */
  fix?: 'amount';
  account: string;
  chainId: string;
};

// Hosts may return a new array view of the same immutable turn records.
function sameHistory(left: ChatSession['turns'], right: ChatSession['turns']): boolean {
  return left === right || (left.length === right.length && left.every((turn, index) => turn === right[index]));
}

/** Privacy-preserving summary of one accepted turn; no prompt, account, arguments, tool names or errors are included. */
export type TurnDiagnostic = Readonly<{
  route: RequestIntent['kind'] | 'unknown';
  /** A completed lookup is verified; other routes report terminal completion, not task success. */
  outcome: 'complete' | 'catalog_empty' | 'selection_empty' | 'selection_invalid' | 'fit_rejected' | 'tool_error'
    | 'evidence_incomplete' | 'cancelled' | 'timeout' | 'budget_exhausted' | 'step_unavailable' | 'error' | 'interrupted';
  /** Applies only to an "other" lookup; an empty selection can coexist with structured balance calls. */
  selection?: 'catalog_empty' | 'selection_empty' | 'selection_invalid' | 'fit_rejected' | 'selected';
  catalogTools?: number;
  selectedTools?: number;
  /** The existing model-reported selection and fit time, when available. */
  selectionMs?: number;
  /** The code of the `AgentError` the turn failed with. */
  errorCode?: AgentErrorCode;
  /** The wallet's refusal code of a preparation, such as `insufficient_balance` or `simulation_failed`. */
  refusal?: string;
  /** What the wallet's dry run of a prepared transaction showed. */
  simulation?: 'ok' | 'failed' | 'unavailable';
  /** Where a realm action stands after this turn: proposed from the catalog, confirmed, asked for values, and so on. `not_found`, `rejected`, `unverified` and `unclear` are also set when an entry matched the words, the catalog was only a fallback, and the reply went on without it. */
  realm?: 'proposed' | 'asked_which' | 'confirmed' | 'asked_values' | 'declined' | 'changed' | 'not_found' | 'rejected' | 'unverified' | 'unclear' | 'prepared';
  /** Where a swap request stands: handed to the host's screen, asked about, or the host could not open it. */
  swap?: 'opened' | 'asked' | 'failed';
  /** Public tool-call events, including invalid and synthetic calls, not provider dispatches. */
  toolCalls: number;
  /** Invalid tool-call events (also included in toolCalls). */
  invalidToolCalls: number;
  /** Tool-error events plus denied or error-status tool-result events; retries may be counted separately. */
  toolErrors: number;
  /** Wall time after turn validation, including time the consumer takes between events. */
  totalMs: number;
}>;

type TurnDiagnosticState = {
  route: TurnDiagnostic['route'];
  selection?: TurnDiagnostic['selection'];
  catalogTools?: number;
  selectedTools?: number;
  selectionMs?: number;
  errorCode?: AgentErrorCode;
  refusal?: string;
  simulation?: TurnDiagnostic['simulation'];
  realm?: TurnDiagnostic['realm'];
  swap?: TurnDiagnostic['swap'];
  toolCalls: number;
  invalidToolCalls: number;
  toolErrors: number;
  verified?: boolean;
  aborted?: boolean;
  timedOut?: boolean;
  budgetDenied?: boolean;
  failure?: 'cancelled' | 'budget_exhausted' | 'step_unavailable' | 'error';
};

export type AgentRunOptions = {
  account?: string;
  signal?: AbortSignal;
  contextTokens?: number;
  /** Host permission, independent of the model's classification. Defaults to false. */
  allowTransactionPreparation?: boolean;
  /**
   * Host permission to prepare calls to functions of user-named realms. Requires
   * `allowTransactionPreparation`. No realm list is applied: the user reviews the unsigned call.
   */
  allowRealmCalls?: boolean;
  onContextCompacted?: (droppedTurns: number) => void;
  /** Called once after an accepted turn finishes, fails, or is closed; observer failures are ignored. */
  onDiagnostic?: (diagnostic: TurnDiagnostic) => void | Promise<void>;
};
/** What one turn needs from the host: the prompt, and how the model should answer it. */
export type AgentSettings = Omit<GenerateSettings, 'prompt' | 'messages'> & { prompt: string };
type RunOptions = AgentRunOptions & {
  contextTokens: number;
  signal: AbortSignal;
  budget: Budget;
  pendingClarification?: PendingClarification;
  onPreparationClarification?: (userText: string, slot?: ClarificationSlot, assetWord?: string) => void;
  balanceReferent?: BalanceReferent;
  onBalanceReferent?: (asset: BalanceReferent) => void;
  /** Host-owned state of a realm action proposed last turn, awaiting the user's choice or values. */
  pendingRealm?: PendingRealm;
  onRealmProposal?: (pending: PendingRealm) => void;
  /** The target the user confirmed, with the request words its values must come from. */
  confirmedRealm?: { target: RealmTarget; text: string };
  /** Host-owned, one-turn state from a prior SDK ambiguity; never derived from model text. */
  pendingPreparation?: PendingPreparation;
  onAmbiguousPreparation?: (pending: PendingPreparation) => void;
  diagnostics?: TurnDiagnosticState;
};
type AccountRunOptions = RunOptions & { account: string };
type AnswerSettings = Omit<GenerateSettings, 'prompt' | 'messages'> & { messages: ModelMessage[] };
// Only these reach the LLM; the rest of RunOptions is host and agent state.
const llmOptions = ({ signal, contextTokens, onContextCompacted }: RunOptions): LLMGenerateOptions =>
  ({ signal, contextTokens, onContextCompacted });
type DoneEvent = Extract<GenerateEvent, { type: 'done' }>;
const REQUEST_TIMEOUT_MS = 5 * 60_000;
const ANSWER_INSTRUCTIONS = {
  explanation: 'Explain briefly in the user’s language using Gno.land conventions and examples. GNOT is native; contract-issued GRC20 tokens are not native coins. Do not infer holdings or take a wallet action. Use no tools.',
  clarification: 'Ask a concise question in the user’s language. For multiple actions, name each and ask which to perform first. Invent no missing details or prerequisite lookups. Prepare nothing.',
  chat: 'Reply naturally to the conversation. You can only explain concepts, read the wallet\'s data, prepare transfers and approvals, and, when the host enables it, prepare a call to a function the user names in a gno.land/r/... realm; if asked for anything else (swap, stake, buy, bridge, send an NFT), say plainly that you cannot. This reply reads no wallet data and prepares nothing: never claim that this reply did. What earlier turns did stays as the conversation shows it: answer a question about it from there and never deny it. Use no tools.',
} as const;

// The model's missing-field guess is not evidence for that field.
function missingPreparationSlot(text: string, proposal: Exclude<PreparationProposal, { operation: 'clarification' }>): ClarificationSlot | undefined {
  if (preparationEvidence(text, proposal)) return undefined;
  const asset = mentionsIdentifier(text, proposal.asset.value, proposal.asset.kind === 'id');
  const same = proposal.recipient.toLowerCase() === proposal.asset.value.toLowerCase();
  const recipient = mentionsIdentifier(text, proposal.recipient, false, same ? 2 : 1);
  const amount = proposal.amount.kind === 'exact'
    ? exactAmountEvidence(text, proposal.amount.value, proposal.asset.value) : fractionEvidence(text, proposal.amount);
  if (asset && amount && !recipient) return 'recipient';
  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const remainder = text.replace(new RegExp(`${escape(proposal.recipient)}|${escape(proposal.asset.value)}`, 'giu'), ' ');
  if (asset && recipient && !amount && !/\d|\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|half|quarter|third|all)\b|(?:절반|전부|모두|전체|한\s*개|두\s*개|세\s*개)/iu.test(remainder)) return 'amount';
  return undefined;
}

// Match complete user-supplied identifiers, not a symbol embedded in another symbol
// or a package path embedded in a longer path.
function mentionsIdentifier(text: string, value: string, exact = false, minimum = 1): boolean {
  const source = exact ? text : text.toLowerCase();
  const needle = exact ? value : value.toLowerCase();
  const identifier = /[\p{L}\p{M}\p{N}_/:.-]/u;
  let matches = 0;
  for (let index = source.indexOf(needle); needle && index !== -1; index = source.indexOf(needle, index + 1)) {
    const before = Array.from(source.slice(0, index)).at(-1) ?? '';
    const after = Array.from(source.slice(index + needle.length))[0] ?? '';
    const koreanParticle = !exact && (/^[a-z0-9.]+$/i.test(needle)
      ? /^\p{Script=Hangul}$/u.test(after) : KOREAN_PARTICLE.test(source.slice(index + needle.length)));
    const punctuation = /^\.+(?:$|[^\p{L}\p{M}\p{N}_/:.-])/u.test(source.slice(index + needle.length));
    if (!identifier.test(before) && (!identifier.test(after) || koreanParticle || punctuation) && ++matches >= minimum) return true;
  }
  return false;
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Built in: the native token's Korean name. The host adds its own with `tokenAliases`. */
const DEFAULT_TOKEN_ALIASES: Readonly<Record<string, string>> = { 그노트: 'GNOT' };
// A number that stands alone, not a part of an address or a path.
const STANDALONE_NUMBER = /(?<![\p{L}\p{N}_./+-])\d+(?:\.\d+)?(?=$|[^\p{L}\p{N}_./%]|\p{Script=Hangul})/gu;
// A Latin word right beside the amount ("1 gnote", "gnote 1개") is the token the user wrote, unless it is a plain word of the sentence.
const WORD_BESIDE_AMOUNT = [
  /(?<![\p{L}\p{N}_./+-])\d+(?:\.\d+)?\s*([A-Za-z][A-Za-z0-9_]{1,15})(?=$|[^\p{L}\p{N}_/.-]|\p{Script=Hangul})/dgu,
  /(?<![\p{L}\p{N}_./:-])([A-Za-z][A-Za-z0-9_]{1,15})\s*\d+(?:\.\d+)?\s*개/dgu,
];
const NOT_A_TOKEN = /^(?:to|of|for|from|in|on|at|with|and|or|the|a|an|my|me|it|token|tokens|coin|coins|unit|units|worth|each|please|pls|now|then|x)$/i;

function restatementQuestion(text: string): string {
  return (/[\uac00-\ud7a3]/u.test(text)
    ? '어떤 거래를 원하시나요? 동작, 받는 사람, 수량과 정확한 자산을 함께 다시 말씀해 주시겠어요? 거래는 준비되지 않았습니다.'
    : 'What transaction would you like? Please restate the action, recipient, amount, and exact asset. No transaction was prepared.') + languageNote(text);
}

/** The amount of a reply that is only a number, with the pending asset before or after it or none ("0.3", "0.3 GNOT", "GNOT 0.3개"). */
function amountReply(text: string, asset: string): string | undefined {
  const word = String.raw`(\p{L}[\p{L}\p{N}._:/-]*)`;
  const match = new RegExp(String.raw`^(?:${word}\s*)?(\d{1,30}(?:\.\d{1,30})?)(?:\s*${word})?$`, 'u')
    .exec(text.trim().replace(/(?:개|으로|로)?[.!]*$/u, ''));
  if (!match || match[1] !== undefined && match[3] !== undefined) return undefined;
  const written = match[1] ?? match[3];
  return written === undefined || written.toLowerCase() === asset.toLowerCase() ? match[2] : undefined;
}

/** Echoes what the user's own words state and asks only for the rest; a model guess is never echoed. */
function missingFieldsQuestion(text: string, voiceText: string, proposal: Exclude<PreparationProposal, { operation: 'clarification' }>): string {
  const same = proposal.recipient.toLowerCase() === proposal.asset.value.toLowerCase();
  const exact = proposal.amount.kind === 'exact' ? proposal.amount.value : undefined;
  const fields = [
    { ko: '받는 사람', en: 'recipient', value: proposal.recipient, stated: mentionsIdentifier(text, proposal.recipient, false, same ? 2 : 1) },
    { ko: '수량', en: 'amount', value: exact,
      stated: proposal.amount.kind === 'exact' ? exactAmountEvidence(text, proposal.amount.value, proposal.asset.value) : fractionEvidence(text, proposal.amount) },
    { ko: '자산', en: 'asset', value: proposal.asset.value, stated: mentionsIdentifier(text, proposal.asset.value, proposal.asset.kind === 'id') },
  ];
  const known = fields.filter(field => field.stated && field.value !== undefined);
  const missing = fields.filter(field => !field.stated);
  if (!known.length || !missing.length) return restatementQuestion(voiceText);
  const korean = /[\uac00-\ud7a3]/u.test(voiceText);
  // A one-word answer is only continued for a single missing field; otherwise the whole request is written again.
  const ask = missing.length === 1
    ? (korean ? `${missing[0].ko}만 알려 주세요.` : `Please tell me only the ${missing[0].en}.`)
    : (korean ? `${missing.map(field => field.ko).join(', ')}을(를) 포함해 요청을 다시 말씀해 주세요.`
      : `Please restate the request including the ${missing.map(field => field.en).join(' and ')}.`);
  return (korean ? `${known.map(field => `${field.ko} ${field.value}`).join(', ')}(으)로 이해했습니다. ${ask} 거래는 준비되지 않았습니다.`
    : `I understood ${known.map(field => `${field.en} ${field.value}`).join(', ')}. ${ask} No transaction was prepared.`) + languageNote(voiceText);
}

function isClarificationReply(text: string): boolean {
  return text.length > 0 && text.length <= 100
    && !bareConfirmation.test(text.trim())
    && !/[?!;]|(?:\b(?:send|transfer|pay|approve|allow|if|not|never|instead|actually|cancel|stop|forget)\b)|(?:보내|송금|전송|승인|허용|하지|아니|만약|취소|그만|됐)/iu.test(text);
}

/** Whether a tool result is a prepared transaction. */
function isPreparedResult(output: unknown): boolean {
  return typeof output === 'object' && output !== null && 'value' in output && typeof output.value === 'object'
    && output.value !== null && 'status' in output.value && output.value.status === 'prepared';
}

/** A wallet action acts for an account: without one the host has to link a wallet first. */
function requireAccount(options: RunOptions): AccountRunOptions {
  if (!options.account) throw new AgentError('AGENT_ACCOUNT_REQUIRED', 'Link a wallet to read wallet data or prepare transactions.');
  return { ...options, account: options.account };
}

function userMessageText(message: ModelMessage): string {
  return message.role !== 'user' ? '' : typeof message.content === 'string' ? message.content
    : message.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n');
}

// Only user-authored standalone address candidates can select a read target.
function addressCandidates(text: string): string[] {
  return Array.from(text.matchAll(/(?:^|[^a-zA-Z0-9_/])(g1[a-zA-Z0-9]*)/gi), match => match[1]);
}

function lookupAccount(intent: Extract<RequestIntent, { kind: 'lookup' }>, messages: ModelMessage[]): string | undefined | null {
  const users = messages.filter(message => message.role === 'user').map(userMessageText);
  const latest = users.at(-1) ?? '';
  const candidates = addressCandidates(latest);
  const backReference = /\b(?:that|same|previous|above)\s+(?:wallet|account|address)\b|(?:그|해당|위|이전|같은)\s*(?:주소|계정|지갑)/i.test(latest);
  // "this/the wallet" may just mean the active account; only a prior address can make it a reference.
  const reference = backReference || /\b(?:this|the)\s+(?:wallet|account|address)\b/i.test(latest);
  const earlier = reference ? users.slice(0, -1).reverse().find(text => addressCandidates(text).length > 0) : undefined;
  const relevant = candidates.length ? candidates : earlier ? addressCandidates(earlier) : [];
  if (new Set(relevant.map(value => value.toLowerCase())).size > 1) return null;
  if (candidates.length === 1 && intent.requests.length === 1 && intent.requests[0].target === 'other') {
    const ownPermissions = /\bmy\b[^.!?;]*\b(?:approvals?|allowances?|permissions?)\b[^.!?;]*\b(?:for|to)\s+g1[a-z0-9]+/i.test(latest)
      || /g1[a-z0-9]+(?:에게|한테|께)/i.test(latest)
        && /(?:내가|제가)[^.!?;]*(?:승인|허용)\s*(?:해\s*)?(?:준|한|했던)|(?:내|나의|제)\s*(?:토큰\s*)?(?:승인|허용)\s*(?:목록|내역|권한)/u.test(latest);
    // An explicitly self-owned allowance names the spender, not another lookup owner.
    if (ownPermissions) return undefined;
  }
  const recipientOnly = candidates.length === 1
    && (/\b(?:to|recipient|spender)\s*[:=]?\s*g1/i.test(latest) || /g1[a-z0-9]+(?:에게|한테|으로)/i.test(latest))
    && (/\b(?:send|pay|transfer|spend)\b|보내|송금|지급/i.test(latest));
  if (recipientOnly) return intent.account === undefined ? undefined : null;
  if (intent.account !== undefined) {
    if (!isValidGnoAddress(intent.account) || !relevant.includes(intent.account)) return null;
    return intent.account;
  }
  if (relevant.length === 1 && isValidGnoAddress(relevant[0])
    && (/(?:주소|계정|지갑)|\b(?:address|account|wallet)\b/i.test(latest))
    && (candidates.length > 0 || reference)) return relevant[0];
  // An unclassified address must not silently fall back to the active account.
  if (relevant.length || backReference) return null;
  if (/(?:address|주소)\s*(?:[:=]|\bis\b)\s*\S+/i.test(latest)) return null;
  return undefined;
}

/** The assistant: an LLM, a harness and a wallet, with the conversation it keeps going. */
export class AIAgent {
  readonly llm: LLM;
  readonly harness: Harness;
  readonly wallet?: WalletSdk;
  /** What was said and called so far. */
  readonly session: ChatSession;
  private readonly onAction?: ActionHandler;
  private readonly chainId: string;
  private readonly balanceAdapter: BalanceAdapter;
  private readonly tokenSymbols: readonly string[];
  private readonly realmCatalog?: RealmCatalog;
  private readonly swap?: SwapOptions;
  private readonly aliases: Readonly<Record<string, string>>;
  private readonly aliasPattern?: RegExp;
  private readonly budget: Partial<Budget>;
  private active?: { controller: AbortController; expiresAt: number };
  private continuation?: {
    account?: string;
    history: ChatSession['turns'];
    clarification?: PendingClarification;
    balance?: BalanceReferent;
    preparation?: PendingPreparation;
    realm?: PendingRealm;
  };
  private revision = 0;
  private runs = 0;
  // Operation ids reach audit logs and budget reservations shared across agents and restarts.
  private readonly instance = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  private operationId(kind: 'balance' | 'prepare' | 'lookup') {
    return `${kind}-${this.instance}-${++this.runs}`;
  }

  constructor({ llm, harness, wallet, onAction, session, chainId = GNO_MAINNET_CHAIN, balanceAdapter = onblocBalanceAdapter, tokenSymbols = [], tokenAliases = {}, realmCatalog, swap, budget = {} }: AIAgentOptions) {
    this.llm = llm;
    this.harness = harness;
    this.wallet = wallet;
    this.onAction = onAction;
    this.session = session ?? createChatSession();
    this.chainId = chainId;
    this.balanceAdapter = balanceAdapter;
    this.tokenSymbols = tokenSymbols;
    this.realmCatalog = realmCatalog;
    this.swap = swap;
    this.aliases = Object.fromEntries(Object.entries({ ...DEFAULT_TOKEN_ALIASES, ...tokenAliases })
      .filter(([word, symbol]) => word.trim() !== '' && symbol.trim() !== '').map(([word, symbol]) => [word.trim().toLowerCase(), symbol.trim()]));
    const words = Object.keys(this.aliases).sort((a, b) => b.length - a.length).map(escapeRegExp);
    // A word of its own, or followed by a Korean particle ("그노트를"), never the start of a longer word.
    if (words.length) this.aliasPattern = new RegExp(String.raw`(?<![\p{L}\p{N}_])(?:${words.join('|')})(?=(?:이랑|랑|에서|에게|한테|께|으로|로|를|을|은|는|이|가|의|와|과|도|만|요)?(?:$|[^\p{L}\p{N}_]))`, 'giu');
    this.budget = { ...budget };
  }

  get turns() {
    return this.session.turns;
  }

  serialize(): string {
    return this.session.serialize();
  }

  /** Forgets the conversation and stops the turn in progress; whatever it still produces is not remembered. */
  reset(): void {
    this.clearPending();
    this.session.reset();
  }

  /** Revokes volatile authority and stops the active turn without forgetting the conversation. */
  clearPending(): void {
    this.revision++;
    this.continuation = undefined;
    this.active?.controller.abort();
    this.active = undefined;
  }

  private executionBudget(contextTokens: number): Budget {
    if (!Number.isSafeInteger(contextTokens) || contextTokens <= 0) throw new RangeError('Invalid model context token limit.');
    if (this.budget.maxTokens === undefined && contextTokens > Math.floor(Number.MAX_SAFE_INTEGER / 2)) {
      throw new RangeError('Default token budget exceeds safe integer range.');
    }
    const budget = { maxSteps: this.budget.maxSteps ?? 5, maxToolCalls: this.budget.maxToolCalls ?? 4,
      maxTokens: this.budget.maxTokens ?? contextTokens * 2, timeoutMs: this.budget.timeoutMs ?? REQUEST_TIMEOUT_MS };
    for (const limit of [budget.maxSteps, budget.maxToolCalls, budget.maxTokens, budget.timeoutMs]) {
      if (!Number.isSafeInteger(limit) || limit <= 0) throw new RangeError('Invalid execution budget.');
    }
    if (budget.timeoutMs > 2_147_483_647) throw new RangeError('Timeout exceeds timer range.');
    return budget;
  }

  /**
   * What this assistant can do under these permissions, for the app's own screen. Written down in
   * code, not asked of the model: the same list answers "what can you do?" in chat. The flags are the
   * ones the run gets; a transaction the host has not enabled is not listed.
   */
  async describeCapabilities({ allowTransactionPreparation = false, allowRealmCalls = false, signal }: {
    allowTransactionPreparation?: boolean; allowRealmCalls?: boolean; signal?: AbortSignal;
  } = {}): Promise<Capability[]> {
    const prepare = allowTransactionPreparation && !!this.wallet && !!this.onAction;
    const realmCall = prepare && allowRealmCalls && !!this.wallet?.callRealm;
    const catalog = realmCall && this.realmCatalog?.list ? await this.realmCatalog.list() : [];
    if (signal?.aborted) return [];
    return capabilitiesOf({
      transfer: prepare, approve: prepare && !!this.wallet?.approve, allowances: !!this.wallet?.getAllowances, realmCall, catalog,
      ...(allowTransactionPreparation && this.swap && { swap: { provider: this.swap.provider ?? 'GnoSwap' } }),
    });
  }

  /** Structured queries need no model; every provider call stays in the same run. */
  async getBalance(request: BalanceRequest, { account, signal }: { account: string; signal?: AbortSignal }): Promise<BalanceResult> {
    const parsed = balanceRequestSchema.parse(request);
    const run = await this.harness.startRun({ account, chainId: this.chainId, operationId: this.operationId('balance'),
      scope: 'read-only', purpose: 'mainnet-read', signal, budget: this.executionBudget(this.llm.contextTokens) });
    try {
      return await readBalance(run, parsed, { account, chainId: this.chainId, adapter: this.balanceAdapter });
    } finally {
      run.close();
    }
  }

  /**
   * One turn of the conversation. Completed answers and tool records are remembered;
   * volatile preparation authority is never restored from that history.
   */
  async *run(settings: AgentSettings, options: AgentRunOptions = {}): AsyncGenerator<GenerateEvent> {
    const { signal, contextTokens = this.llm.contextTokens, onContextCompacted } = options;
    if (!Number.isSafeInteger(contextTokens) || contextTokens <= 0 || contextTokens > this.llm.contextTokens) throw new RangeError('contextTokens must be a positive integer within the model context.');
    const budget = this.executionBudget(contextTokens);
    if (this.active) {
      if (Date.now() < this.active.expiresAt) throw new AgentError('AGENT_TURN_ACTIVE', 'A conversation already has an active turn.');
      // The turn outlived its deadline: its generator was abandoned, not drained. Evict it.
      this.clearPending();
    }
    if (!settings.prompt.trim()) throw new TypeError('A conversation prompt must not be empty.');
    if (settings.prompt.length > CHAT_PROMPT_MAX_LENGTH) {
      throw new AgentError('AGENT_PROMPT_LIMIT', `Prompts must not exceed ${CHAT_PROMPT_MAX_LENGTH} characters; shorten the request.`);
    }
    const outputTokens = settings.maxOutputTokens ?? DEFAULT_GENERATE_SETTINGS.maxOutputTokens;
    if (!Number.isSafeInteger(outputTokens) || outputTokens <= 0) throw new RangeError('maxOutputTokens must be a positive integer.');
    if (outputTokens > contextTokens) throw new RangeError('maxOutputTokens exceeds the model context.');
    // Every turn starts with the structured classification call, which is capped at 512 tokens.
    const reservedOutput = Math.min(outputTokens, 512);
    // Reject an oversized current request unchanged, before discovery or wallet access.
    const current = [{ role: 'user' as const, content: settings.prompt }];
    if (estimateContextInput([settings.system, current]) + reservedOutput > contextTokens) {
      throw new AgentError('AGENT_CONTEXT_LIMIT', 'Current request exceeds the conversation context; shorten it.');
    }
    // Classification runs first with the agent's own fixed instructions, so a small window fails here, clearly.
    if (estimateContextInput([CLASSIFIER_PROMPT, current]) + reservedOutput > contextTokens) {
      throw new AgentError('AGENT_CONTEXT_LIMIT', 'The context window cannot hold the agent’s routing instructions and this request; raise contextTokens.');
    }

    const revision = this.revision;
    const controller = new AbortController();
    this.active = { controller, expiresAt: Date.now() + budget.timeoutMs };
    const abort = () => controller.abort(signal?.reason);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    const { prompt, ...generation } = settings;
    let answer = '';
    let calls: CallRecord[] = [];
    let completed = false;
    const diagnostics: TurnDiagnosticState | undefined = options.onDiagnostic
      ? { route: 'unknown', toolCalls: 0, invalidToolCalls: 0, toolErrors: 0 } : undefined;
    const diagnosticStarted = diagnostics ? Date.now() : 0;
    let history = this.session.turns;
    const saved = this.continuation;
    const continuation = saved && saved.account === options.account && sameHistory(saved.history, history) ? saved : undefined;
    const preparation = continuation?.preparation;
    this.continuation = undefined;
    let nextClarification: PendingClarification | undefined;
    let nextBalanceReferent: BalanceReferent | undefined;
    let nextPreparation: PendingPreparation | undefined;
    let nextRealm: PendingRealm | undefined;
    try {
      const events = this.execute({ ...generation, messages: this.session.messages(prompt) }, {
        ...options,
        signal: controller.signal,
        contextTokens,
        budget,
        diagnostics,
        pendingPreparation: options.allowTransactionPreparation ? preparation : undefined,
        onAmbiguousPreparation: (pending) => { nextPreparation = pending; },
        pendingRealm: options.allowTransactionPreparation && options.allowRealmCalls ? continuation?.realm : undefined,
        onRealmProposal: (pending) => { nextRealm = pending; },
        pendingClarification: options.allowTransactionPreparation ? continuation?.clarification : undefined,
        onPreparationClarification: (text, slot, assetWord) => { nextClarification = { text, slot, ...(assetWord && { assetWord }) }; },
        balanceReferent: continuation?.balance,
        onBalanceReferent: (asset) => { nextBalanceReferent = asset; },
        onContextCompacted: (count) => {
          if (revision !== this.revision || controller.signal.aborted) return;
          nextClarification = undefined;
          nextBalanceReferent = undefined;
          nextPreparation = undefined;
          nextRealm = undefined;
          const unchanged = sameHistory(history, this.session.turns);
          this.session.trimOldest(count);
          if (unchanged) history = this.session.turns;
          onContextCompacted?.(count);
        },
      });
      for await (const event of events) {
        if (diagnostics) {
          if (event.type === GenerateEventType.ToolCall) {
            diagnostics.toolCalls++;
            if (event.invalid) diagnostics.invalidToolCalls++;
          } else if (event.type === GenerateEventType.ToolError) diagnostics.toolErrors++;
          else if (event.type === GenerateEventType.ToolResult && typeof event.output === 'object' && event.output !== null) {
            const output = event.output;
            if ('kind' in output && output.kind === 'denied') {
              diagnostics.toolErrors++;
              if ('code' in output && output.code === 'BUDGET_EXHAUSTED') diagnostics.budgetDenied = true;
            } else if ('kind' in output && output.kind === 'result' && 'value' in output
              && typeof output.value === 'object' && output.value !== null) {
              const value = output.value;
              if ('status' in value && value.status === 'error') {
                diagnostics.toolErrors++;
                // Only a short code from a fixed vocabulary: never the wallet's message.
                if ('code' in value && typeof value.code === 'string' && /^[a-z_]{1,40}$/.test(value.code)) {
                  diagnostics.refusal = value.code;
                  if (value.code === 'simulation_failed') diagnostics.simulation = 'failed';
                }
              } else if ('status' in value && value.status === 'prepared') {
                const simulation = 'simulation' in value && typeof value.simulation === 'object' && value.simulation !== null && 'ok' in value.simulation ? value.simulation.ok : undefined;
                if (simulation !== undefined) diagnostics.simulation = simulation === true ? 'ok' : 'unavailable';
                if (event.name === ToolName.CallRealm) diagnostics.realm = 'prepared';
              }
            }
          } else if (event.type === GenerateEventType.Done) {
            if (event.aborted) diagnostics.aborted = true;
            diagnostics.verified = event.verifiedAnswer === true;
          }
        }
        if (event.type === GenerateEventType.Text) answer += event.delta;
        else if (event.type === GenerateEventType.ToolCall || event.type === GenerateEventType.ToolResult || event.type === GenerateEventType.ToolError) {
          calls = applyToolEvent(calls, event);
        }
        if (event.type === GenerateEventType.Done && !completed) {
          completed = true;
          if (revision === this.revision && !controller.signal.aborted && !event.aborted) {
            const unchanged = sameHistory(history, this.session.turns);
            const remember = canRememberTurn(event);
            const remembered = remember && this.session.complete(prompt, withoutToolData(answer), describeToolRecord(calls));
            if (event.finishReason === 'stop' && unchanged && (!remember || remembered)) {
              this.continuation = { account: options.account, history: this.session.turns,
                clarification: options.allowTransactionPreparation ? nextClarification : undefined,
                balance: remembered && event.verifiedAnswer ? nextBalanceReferent : undefined,
                preparation: remembered && options.allowTransactionPreparation ? nextPreparation : undefined,
                realm: remembered && options.allowTransactionPreparation && options.allowRealmCalls ? nextRealm : undefined };
            }
            if (remember && !remembered) {
              yield { ...event, warnings: [...event.warnings, 'This completed answer exceeds conversation storage limits and was not retained. Future turns will not include this exchange.'] };
              continue;
            }
          }
        }
        yield event;
      }
    } catch (error) {
      if (diagnostics && error instanceof AgentError) diagnostics.errorCode = error.code;
      if (diagnostics) diagnostics.failure = isAgentError(error, 'AGENT_RUN_CANCELLED') ? 'cancelled'
        : isAgentError(error, 'AGENT_CLOUD_BUDGET_EXHAUSTED') ? 'budget_exhausted'
          : isAgentError(error, 'AGENT_RUN_CANNOT_START_STEP') ? 'step_unavailable' : 'error';
      throw error;
    } finally {
      const wasAborted = controller.signal.aborted;
      if (revision === this.revision && (controller.signal.aborted || !completed)) this.continuation = undefined;
      controller.abort();
      signal?.removeEventListener('abort', abort);
      if (this.active?.controller === controller) this.active = undefined;
      if (diagnostics && options.onDiagnostic) {
        const { route, selection, catalogTools, selectedTools, selectionMs, errorCode, refusal, simulation, realm, swap, toolCalls, invalidToolCalls, toolErrors } = diagnostics;
        const outcome: TurnDiagnostic['outcome'] = diagnostics.timedOut && !signal?.aborted ? 'timeout'
          : wasAborted || diagnostics.aborted || diagnostics.failure === 'cancelled' ? 'cancelled'
            : diagnostics.failure ?? (!completed ? 'interrupted'
              : route === 'lookup' && !diagnostics.verified
                ? diagnostics.budgetDenied ? 'budget_exhausted'
                  : toolErrors || invalidToolCalls ? 'tool_error'
                    : selection && selection !== 'selected' ? selection : 'evidence_incomplete'
                : diagnostics.budgetDenied ? 'budget_exhausted'
                  : !diagnostics.verified && (toolErrors || invalidToolCalls) ? 'tool_error' : 'complete');
        const diagnostic: TurnDiagnostic = { route, outcome, toolCalls, invalidToolCalls, toolErrors,
          totalMs: Date.now() - diagnosticStarted,
          ...(selection === undefined ? {} : { selection }),
          ...(catalogTools === undefined ? {} : { catalogTools }),
          ...(selectedTools === undefined ? {} : { selectedTools }),
          ...(selectionMs === undefined ? {} : { selectionMs }),
          ...(errorCode === undefined ? {} : { errorCode }), ...(refusal === undefined ? {} : { refusal }),
          ...(simulation === undefined ? {} : { simulation }), ...(realm === undefined ? {} : { realm }), ...(swap === undefined ? {} : { swap }) };
        try {
          const result = options.onDiagnostic(diagnostic);
          if (result) void Promise.resolve(result).catch(() => {});
        } catch { /* Diagnostics must not change the turn. */ }
      }
    }
  }

  /** Classifies the request on the history in `settings.messages`, then answers it by its route. */
  private async *execute(settings: GenerateSettings, {
    account, signal, contextTokens, budget, onContextCompacted, allowTransactionPreparation = false, allowRealmCalls = false,
    pendingClarification, onPreparationClarification, balanceReferent, onBalanceReferent,
    pendingPreparation, onAmbiguousPreparation, pendingRealm, onRealmProposal, diagnostics,
  }: RunOptions): AsyncGenerator<GenerateEvent> {
    const started = Date.now();
    const controller = new AbortController();
    const abort = () => controller.abort(signal?.reason);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      if (diagnostics) diagnostics.timedOut = true;
      controller.abort(new Error('Wallet request timed out.'));
    }, budget.timeoutMs);
    // A deadline stops the turn like a cancellation; the warning tells the host which one it was.
    const timeoutWarnings = () => timedOut && !signal?.aborted ? [`The request timed out after ${budget.timeoutMs} ms.`] : [];
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    let firstVisibleAt: number | undefined;
    let activeOptions: RunOptions | undefined;
    const compact = (count: number) => {
      pendingClarification = undefined;
      balanceReferent = undefined;
      pendingPreparation = undefined;
      pendingRealm = undefined;
      if (activeOptions) {
        activeOptions.pendingClarification = undefined;
        activeOptions.balanceReferent = undefined;
        activeOptions.pendingPreparation = undefined;
      }
      onContextCompacted?.(count);
    };
    try {
      if (controller.signal.aborted) { yield { ...this.done(controller.signal), warnings: timeoutWarnings() }; return; }
      const messages: ModelMessage[] = settings.messages ?? [{ role: 'user', content: settings.prompt }];
      const latest = messages.at(-1);
      const choice = latest?.role === 'user' && typeof latest.content === 'string' ? latest.content.trim() : '';
      if (pendingClarification && bareConfirmation.test(choice)) {
        const question = restatementQuestion(pendingClarification.text);
        onPreparationClarification?.(pendingClarification.text, pendingClarification.slot);
        yield { type: 'text', delta: question };
        yield { ...this.done(controller.signal), messages: [{ role: 'assistant', content: question }] };
        return;
      }
      // A realm action proposed last turn: the reply picks it, declines it, supplies its values or is a new request.
      const realmPending = pendingRealm && allowTransactionPreparation && allowRealmCalls && pendingRealm.account === account
        && pendingRealm.chainId === this.chainId ? pendingRealm : undefined;
      let realmRun: RunOptions['confirmedRealm'];
      if (realmPending) {
        const reply = readRealmReply(choice, realmPending);
        if (reply && reply.kind !== 'confirm') {
          if (diagnostics) diagnostics.realm = reply.kind === 'decline' ? 'declined' : 'asked_which';
          const message = reply.kind === 'decline' ? realmActionDeclined(realmPending.request) : askWhichRealmAction(realmPending.request);
          if (reply.kind === 'which') onRealmProposal?.(realmPending);
          yield { type: 'text', delta: message };
          yield { ...this.done(controller.signal), messages: [{ role: 'assistant', content: message }] };
          return;
        }
        if (reply) realmRun = { target: reply.target, text: realmPending.request };
        else if (realmPending.confirmed && (bareConfirmation.test(choice) || isClarificationReply(choice))) {
          // Once confirmed, a yes can only be a value: the answer to a parameter whose choices include it.
          const answersChoice = Object.values(realmPending.targets[0].choices).some(choices => mentionedChoices(choice, choices).length > 0);
          const text = bareConfirmation.test(choice) && !answersChoice ? realmPending.request : `${realmPending.request}\n${choice}`;
          if (text.length <= MAX_REALM_REQUEST_LENGTH) realmRun = { target: realmPending.targets[0], text };
        }
      }
      const pendingChoice = pendingPreparation && pendingPreparation.account === account && pendingPreparation.chainId === this.chainId ? pendingPreparation : undefined;
      const fixedAmount = pendingChoice?.fix === 'amount' ? amountReply(this.aliased(choice), pendingChoice.proposal.asset.value) : undefined;
      const selected = pendingChoice && (fixedAmount !== undefined || pendingChoice.candidateIds.includes(choice)) ? choice : undefined;
      const classified = selected || realmRun
        ? { aborted: false as const, intent: { kind: realmRun ? 'call' as const : 'prepare' as const }, messages,
          metrics: { totalMs: 0, ttftMs: null, outputTokens: 0 }, warnings: [] as string[] }
        : await classifyRequest(this.llm, settings, { signal: controller.signal, contextTokens, onContextCompacted: compact });
      if (classified.aborted || controller.signal.aborted) {
        if (diagnostics) diagnostics.aborted = true;
        yield { ...this.done(controller.signal), warnings: [...classified.warnings, ...timeoutWarnings()], metrics: { ...classified.metrics, totalMs: Date.now() - started, ttftMs: null } };
        return;
      }
      if (realmRun && diagnostics) diagnostics.realm = 'confirmed';
      const options: RunOptions = activeOptions = { account, signal: controller.signal, contextTokens, budget, onContextCompacted: compact, allowTransactionPreparation, allowRealmCalls,
        onAmbiguousPreparation, onRealmProposal, confirmedRealm: realmRun,
        pendingPreparation: selected && pendingChoice ? fixedAmount === undefined ? pendingChoice
          : { ...pendingChoice, proposal: { ...pendingChoice.proposal, amount: { kind: 'exact', value: fixedAmount } } } : undefined,
        pendingClarification, onPreparationClarification, balanceReferent, onBalanceReferent, diagnostics };
      const { prompt: _prompt, ...answerSettings } = settings;
      // A short reply continues a clarification, unless the classifier read it as a new lookup.
      const intent = pendingClarification?.slot && classified.intent.kind !== 'lookup' && isClarificationReply(choice)
        ? { kind: 'prepare' as const } : classified.intent;
      if (diagnostics) diagnostics.route = intent.kind;
      const events = this.answerRequest(intent, { ...answerSettings, messages: classified.messages }, options);
      for await (const event of events) {
        if (firstVisibleAt === undefined && (event.type === 'text' || event.type === 'reasoning' || event.type === 'tool-call')) firstVisibleAt = Date.now();
        if (event.type !== 'done') { yield event; continue; }
        const outputTokens = classified.metrics.outputTokens !== undefined && event.metrics.outputTokens !== undefined
          ? classified.metrics.outputTokens + event.metrics.outputTokens : undefined;
        yield { ...event, warnings: [...classified.warnings, ...event.warnings, ...timeoutWarnings()], metrics: {
          ...event.metrics, totalMs: Date.now() - started, ttftMs: firstVisibleAt === undefined ? null : firstVisibleAt - started,
          outputTokens, tokensPerSec: undefined,
        } };
      }
    } catch (error) {
      if (!controller.signal.aborted) throw error;
      yield { ...this.done(controller.signal), warnings: timeoutWarnings(), metrics: { totalMs: Date.now() - started, ttftMs: firstVisibleAt === undefined ? null : firstVisibleAt - started } };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      controller.abort();
    }
  }

  private async *answerRequest(intent: RequestIntent, settings: AnswerSettings, options: RunOptions): AsyncGenerator<GenerateEvent> {
    const text = this.userText(settings);
    // A dash after a number is a range (block 100 - 200), not a sign.
    if (options.allowTransactionPreparation && /(?<!\d\s*)(?:^|[^\p{L}\p{N}])[-−]\s*\d/u.test(text)
      && /(?:\b(?:send|transfer|pay|approve|allow)\b|보내|송금|전송|승인|허용)/iu.test(text)) {
      const question = /[\uac00-\ud7a3]/u.test(text)
        ? '거래 금액은 음수일 수 없습니다. 유효한 금액을 입력해 주세요. 거래는 준비되지 않았습니다.'
        : 'The transaction amount cannot be negative. Please specify a valid amount. No transaction was prepared.';
      yield { type: 'text', delta: question };
      yield { ...this.done(options.signal), messages: [{ role: 'assistant', content: question }] };
      return;
    }
    // A question about the assistant itself is answered from the written-down list, not by the model; the
    // router may call it a lookup ("show the feature list"), but a preparation or a call is an action.
    if (intent.kind !== 'prepare' && intent.kind !== 'call' && capabilitiesQuestion(text)) {
      const message = renderCapabilities(text, await this.describeCapabilities({ ...options }));
      yield { type: 'text', delta: message };
      yield { ...this.done(options.signal), messages: [{ role: 'assistant', content: message }] };
      return;
    }
    // The router sends a swap, which it does not do, to chat: the host's swap screen may still take it.
    if ((intent.kind === 'chat' || intent.kind === 'clarification') && (yield* this.offerSwap(text, options))) return;
    // The router sends an action it does not know to chat: the host's catalog may still hold it.
    const account = options.account;
    if ((intent.kind === 'chat' || intent.kind === 'clarification') && account && this.realmFallbackAllowed(options)) {
      if (yield* this.proposeRealmAction(text, { ...options, account }, true)) return;
    }
    if (intent.kind === 'explanation' || intent.kind === 'clarification' || intent.kind === 'chat') {
      yield* guardAnswer(this.llm.generate({
        ...settings, tools: undefined, outputSchema: undefined,
        system: [settings.system ?? this.prompt(), intent.kind === 'chat' && this.swap ? this.swapChatInstruction() : ANSWER_INSTRUCTIONS[intent.kind],
          options.allowTransactionPreparation
            ? 'The host permits unsigned preparation for eligible requests, but this reply uses no tools and prepares nothing. Do not claim preparation is globally disabled. Earlier turns may have prepared a transaction or read data; the conversation shows it, and a question about it is answered from there, never denied.'
            : 'This run cannot prepare transactions.'].join('\n\n'),
      }, llmOptions(options)), () => true, intent);
    } else if (intent.kind === 'lookup') {
      const target = lookupAccount(intent, settings.messages);
      if (target === null) {
        const question = localized(this.userText(settings), 'Which single valid Gno public address should I look up?', '조회할 Gno 공개 주소 하나를 정확히 알려 주세요.');
        yield { type: 'text', delta: question };
        yield { ...this.done(options.signal), messages: [{ role: 'assistant', content: question }] };
        return;
      }
      yield* this.answerLookups(intent, settings, requireAccount({ ...options, account: target ?? options.account }), options.account);
    } else if (intent.kind === 'call') {
      yield* this.prepareRealmCall(settings, requireAccount(options));
    } else {
      const { account } = requireAccount(options);
      if (!options.allowTransactionPreparation || !this.wallet || !this.onAction) {
        yield { type: 'text', delta: 'Transaction preparation is not enabled for this run. No transaction was prepared.' };
        yield this.done(options.signal);
        return;
      }
      const selected = options.pendingPreparation;
      const typed = this.userText(settings);
      const pending = options.pendingClarification;
      // The host's token aliases are read as the symbol first. A reply that names the symbol of a token the
      // user left out or got wrong goes back into that request, which then has to stand on its own.
      const written = this.aliased(typed);
      const restated = selected ? undefined : this.restateAsset(pending, written);
      const reply = restated ?? written;
      // A short reply ("GNOT") has no language of its own: the fixed replies follow the request it answers.
      const voice = (text: string) => /[\uac00-\ud7a3]/u.test(text) ? text : pending?.text ?? text;
      const hasPriorTurn = settings.messages.some(message => message.role === 'user' && message.content === pending?.text);
      const planningReply = options.balanceReferent
        ? reply.replace(/\bof\s+(?:it|that)\b/iu, `of my ${options.balanceReferent.request.value}`)
          .replace(/그\s*(?=절반|전부|일부|반)/u, `내 ${options.balanceReferent.request.value} `)
        : reply;
      const messages: ModelMessage[] = restated !== undefined ? [{ role: 'user', content: restated }]
        : pending?.slot && isClarificationReply(reply) && !hasPriorTurn
          ? [{ role: 'user', content: `${this.aliased(pending.text)}\n${reply}` }]
          : planningReply !== typed ? [...settings.messages.slice(0, -1), { role: 'user', content: planningReply }] : settings.messages;
      let proposal: PreparationProposal;
      let completion = this.done(options.signal);
      let assetWord: string | undefined;
      if (selected) {
        proposal = selected.fix ? selected.proposal : { ...selected.proposal, asset: { kind: 'id', value: typed.trim() } };
      } else {
        let planned: PreparationPlanning;
        try {
          planned = await proposePreparation(this.llm, messages, { ...options, tokenSymbols: this.tokenSymbols });
        } catch (error) {
          if (!isAgentError(error, 'AGENT_PREPARATION_INVALID')) throw error;
          options.onPreparationClarification?.(reply);
          const question = restatementQuestion(voice(reply));
          yield { type: 'text', delta: question };
          yield { ...completion, messages: [{ role: 'assistant', content: question }] };
          return;
        }
        completion = { ...completion, metrics: planned.metrics, warnings: planned.warnings };
        if (planned.aborted || options.signal.aborted) { yield { ...completion, aborted: true }; return; }
        proposal = planned.proposal;
        assetWord = planned.assetWord;
      }
      if (proposal.operation === 'clarification') {
        // The parser found no transfer or approval to complete: a swap or the host's catalog may hold what was meant.
        if (!selected && (yield* this.offerSwap(typed, options))) return;
        if (!selected && this.realmFallbackAllowed(options)
          && (yield* this.proposeRealmAction(typed, { ...options, account }, true))) return;
        options.onPreparationClarification?.(reply, clarificationSlot(proposal.question), assetWord);
        yield { type: 'text', delta: proposal.question };
        yield { ...completion, messages: [{ role: 'assistant', content: proposal.question }] };
        return;
      }
      const current = reply;
      const prior = pending && this.aliased(pending.text);
      const candidate = proposal;
      const amountIn = (text: string) => candidate.amount.kind === 'fraction'
        ? fractionEvidence(text, candidate.amount) : exactAmountEvidence(text, candidate.amount.value, candidate.asset.value);
      const continuation = !selected && !!prior && !!options.pendingClarification?.slot
        && options.pendingClarification.slot !== 'asset' && isClarificationReply(current)
        && (options.pendingClarification!.slot !== 'recipient'
          || !/(?:\b(?:to|for)\s+[\p{L}\p{N}][\p{L}\p{N}._:/-]*|[\p{L}\p{N}._:/-]+(?:에게|한테|께))/iu.test(prior))
        && mentionsIdentifier(prior, candidate.asset.value, candidate.asset.kind === 'id')
        && (options.pendingClarification!.slot === 'recipient' || mentionsIdentifier(prior, candidate.recipient))
        && (options.pendingClarification!.slot === 'amount' || amountIn(prior))
        && (options.pendingClarification!.slot === 'amount'
          ? !amountIn(prior) && amountIn(current)
          : !mentionsIdentifier(prior, options.pendingClarification!.slot === 'recipient' ? candidate.recipient : candidate.asset.value)
            && mentionsIdentifier(current, options.pendingClarification!.slot === 'recipient' ? candidate.recipient : candidate.asset.value))
        && !preparationEvidence(prior + '\n' + current, proposal);
      const relative = /(?:\b(?:half|quarter|third|all)\s+of\s+(?:it|that)\b|그\s*(?:절반|전부|일부|반))/iu.test(current);
      const referent = options.balanceReferent;
      const referencedAsset = relative && referent && proposal.asset.kind === referent.request.kind
        && (proposal.asset.kind === 'id' ? proposal.asset.value === referent.request.value
          : proposal.asset.value.toLowerCase() === referent.request.value.toLowerCase());
      const authorizedText = continuation ? prior + '\n' + current : referencedAsset
        ? current.replace(/\bof\s+(?:it|that)\b/iu, `of my ${referent.request.value}`).replace(/그\s*(?=절반|전부|일부|반)/u, `내 ${referent.request.value} `)
        : current;
      const referentShare = referencedAsset ? balanceShareEvidence(authorizedText) : undefined;
      if (referentShare) proposal = { ...proposal, amount: { kind: 'fraction', ...referentShare } };
      if (!selected && !mentionsIdentifier(authorizedText, proposal.recipient)) {
        options.onPreparationClarification?.(current, missingPreparationSlot(current, proposal));
        const id = `prepare-${++this.runs}:target`;
        const input = { [proposal.operation === 'transfer' ? 'to' : 'spender']: proposal.recipient,
          amount: proposal.amount.kind === 'exact' ? proposal.amount.value : `${proposal.amount.numerator}/${proposal.amount.denominator}`,
          token: proposal.asset.value };
        yield { type: 'tool-call', id, name: proposal.operation, input, invalid: false };
        yield { type: 'tool-result', id, name: proposal.operation, output: { kind: 'denied', code: 'TARGET_CHANGED' } };
        const question = missingFieldsQuestion(current, voice(current), proposal);
        yield { type: 'text', delta: question };
        yield { ...completion, messages: [{ role: 'assistant', content: question }] };
        return;
      }
      const evidence = selected ? undefined : preparationEvidence(authorizedText, proposal);
      if (evidence) {
        options.onPreparationClarification?.(current);
        yield { type: 'text', delta: (/[\uac00-\ud7a3]/u.test(voice(current))
          ? evidence === 'multiple' ? '한 번에 한 거래만 준비할 수 있습니다. 하나의 동작, 받는 사람, 자산을 선택해 주세요. 거래는 준비되지 않았습니다.'
            : '송금 또는 승인할 내용과 받는 사람, 수량, 자산을 명확하게 다시 말씀해 주시겠어요? 거래는 준비되지 않았습니다.'
          : evidence === 'multiple' ? 'Please choose one action, recipient, and asset for one transaction. No transaction was prepared.'
            : 'Could you explicitly restate the transfer or approval, recipient, amount, and asset? No transaction was prepared.') + languageNote(current) };
        yield completion;
        return;
      }
      if (!selected && !mentionsIdentifier(authorizedText, proposal.asset.value, proposal.asset.kind === 'id')
        && /(?:\b(?:half|quarter|third|all)\s+of\s+(?:it|that)\b|그\s*(?:절반|전부|일부|반))/iu.test(current)) {
        yield { type: 'text', delta: /[\uac00-\ud7a3]/u.test(voice(current))
          ? '어떤 자산의 잔액인가요? 자산과 거래 내용을 명확히 다시 알려 주시겠어요? 거래는 준비되지 않았습니다.'
          : 'Which asset balance do you mean? Please restate the asset and transaction explicitly. No transaction was prepared.' };
        yield completion;
        return;
      }
      if (!selected && proposal.amount.kind === 'fraction' && !fractionEvidence(authorizedText, proposal.amount)) {
        const value = pairedDecimalAmount(authorizedText, proposal.asset.value);
        if (value) {
          proposal = { ...proposal, amount: { kind: 'exact', value } };
        } else {
          yield { type: 'text', delta: /[\uac00-\ud7a3]/u.test(voice(current))
            ? '정확한 수량이나 잔액의 명확한 비율을 알려 주시겠어요? 거래는 준비되지 않았습니다.'
            : 'Please specify the exact amount or an unambiguous share of the balance. No transaction was prepared.' };
          yield completion;
          return;
        }
      }
      if (!selected && proposal.recipient.toLowerCase() === proposal.asset.value.toLowerCase()
        && !mentionsIdentifier(authorizedText, proposal.recipient, false, 2)) {
        options.onPreparationClarification?.(current, missingPreparationSlot(current, proposal));
        yield { type: 'text', delta: /[\uac00-\ud7a3]/u.test(voice(authorizedText))
          ? '받는 사람이 누구인가요? 자산과 받는 사람을 각각 확인해 주세요. 거래는 준비되지 않았습니다.'
          : 'Who is the recipient? Please identify the recipient separately from the asset. No transaction was prepared.' };
        yield completion;
        return;
      }
      if (!selected && (!mentionsIdentifier(authorizedText, proposal.recipient)
        || !mentionsIdentifier(authorizedText, proposal.asset.value, proposal.asset.kind === 'id')
        || proposal.amount.kind === 'exact' && !exactAmountEvidence(authorizedText, proposal.amount.value, proposal.asset.value))) {
        options.onPreparationClarification?.(current, missingPreparationSlot(current, proposal));
        yield { type: 'text', delta: missingFieldsQuestion(authorizedText, voice(authorizedText), proposal) };
        yield completion;
        return;
      }
      const action = proposal.operation;
      // Only now may the address book be read; the model never sees it.
      const contacts: Contact[] = [];
      const all = createWalletTools({ sdk: this.wallet, chainId: this.chainId, account, contacts, userText: current,
        authorizedRecipient: selected?.proposal.recipient ?? (continuation ? proposal.recipient : undefined), onAction: this.onAction });
      if (!Object.hasOwn(all, action)) {
        yield { type: 'text', delta: `The wallet does not support ${action}. No transaction was prepared.` };
        yield completion;
        return;
      }
      const run = await this.harness.startRun({ account, chainId: this.chainId, operationId: this.operationId('prepare'),
        scope: 'prepare-wallet', purpose: 'mainnet-read', walletTools: { [action]: all[action] }, signal: options.signal, budget: options.budget });
      try {
        for (const contact of await loadContacts(this.wallet, run.signal)) contacts.push(contact);
        const whom = selected ? undefined : askWhichRecipient(messages, contacts);
        if (whom !== undefined) {
          options.onPreparationClarification?.(current);
          yield { type: 'text', delta: whom };
          yield { ...completion, messages: [{ role: 'assistant', content: whom }] };
          return;
        }
        yield* this.prepareEvents(proposal, run, completion, pending => {
          const recipient = contacts.find(contact => contact.alias.trim().toLowerCase() === proposal.recipient.trim().toLowerCase())?.address
            ?? proposal.recipient;
          options.onAmbiguousPreparation?.({ ...pending, proposal: { ...pending.proposal, recipient } });
        }, current, options.onPreparationClarification, referentShare ? referent : undefined);
      } catch (error) {
        if (!run.signal.aborted) throw error;
        yield { ...completion, aborted: true };
      } finally { run.close(); }
    }
  }

  private async *prepareEvents(proposal: Exclude<PreparationProposal, { operation: 'clarification' }>,
    run: HarnessRun, completion: DoneEvent, onAmbiguousPreparation: ((pending: PendingPreparation) => void) | undefined,
    userText: string, onClarification?: (text: string) => void, referent?: BalanceReferent): AsyncGenerator<GenerateEvent> {
    let amount: string;
    let token = proposal.asset.value;
    if (proposal.amount.kind === 'fraction') {
      const request: BalanceRequest = Object.freeze({ kind: 'one', asset: Object.freeze(proposal.asset) });
      const id = `${run.operationId}:balance`;
      yield { type: 'tool-call', id, name: balanceToolDefinition.name, input: request, invalid: false };
      const output = await this.balanceDecision(run, request);
      yield { type: 'tool-result', id, name: balanceToolDefinition.name, output };
      const result = output.kind === 'result' ? balanceResultSchema.safeParse(output.value) : undefined;
      let failure: string | undefined;
      const asset = result?.success && result.data.status === 'complete' ? result.data.assets[0] : undefined;
      if (!asset || referent && (asset.kind !== referent.kind || asset.assetId !== referent.assetId
        || asset.decimals !== referent.decimals || asset.kind === 'token' && !asset.assetId.includes('/'))) {
        failure = /[\uac00-\ud7a3]/u.test(userText)
          ? '자산의 잔액을 정확히 확인하지 못했습니다. 정확한 토큰 심볼 또는 경로와 수량을 포함해 요청을 다시 말씀해 주시겠어요? 거래는 준비되지 않았습니다.'
          : 'The asset balance could not be verified. Could you restate the request with the exact token symbol or path and amount? No transaction was prepared.';
      } else {
        // Display amounts must reach the wallet with the same asset, never an ambiguous symbol or base-unit alias.
        if (referent) token = asset.kind === 'token' ? asset.assetId : asset.symbol;
        const numerator = BigInt(asset.amount) * BigInt(proposal.amount.numerator);
        const denominator = BigInt(proposal.amount.denominator);
        if (numerator % denominator !== 0n) {
          failure = 'The requested share cannot be represented in this asset’s smallest unit. Specify an exact amount. No transaction was prepared.';
        } else {
          const share = numerator / denominator;
          // An ugnot token string means base units to the wallet tool.
          amount = proposal.asset.value === 'ugnot' ? share.toString() : fromBaseUnits(share, asset.decimals);
        }
      }
      if (failure !== undefined) {
        if (!run.auditFailed && !run.signal.aborted) onClarification?.(userText);
        yield { type: 'text', delta: failure };
        yield { ...completion, aborted: run.signal.aborted, warnings: [...completion.warnings,
          ...(run.auditFailed ? ['Audit logging failed; transaction preparation was stopped.'] : [])] };
        return;
      }
    } else {
      amount = proposal.amount.value;
    }
    const name = proposal.operation;
    const id = `${run.operationId}:${name}`;
    // The host sees the same validated arguments before the call is dispatched.
    const input = Object.freeze({ [name === 'transfer' ? 'to' : 'spender']: proposal.recipient, amount: amount!, token });
    const events = (async function* (): AsyncGenerator<GenerateEvent> {
      yield { type: 'tool-call', id, name, input, invalid: false };
      const output = await run.dispatch({ name, input });
      if (!referent && !run.signal.aborted && !run.auditFailed && proposal.asset.kind === 'symbol' && output.kind === 'result'
        && typeof output.value === 'object' && output.value !== null && 'code' in output.value
        && output.value.code === 'ambiguous_token' && 'candidateIds' in output.value
        && Array.isArray(output.value.candidateIds) && output.value.candidateIds.length >= 2
        && output.value.candidateIds.every((id: unknown) => typeof id === 'string' && id.length > 0)) {
        onAmbiguousPreparation?.({ proposal, candidateIds: [...output.value.candidateIds],
          account: run.context.account, chainId: run.context.chainId });
      }
      yield { type: 'tool-result', id, name, output };
      yield { ...completion, aborted: run.signal.aborted };
    })();
    let clarification: string | undefined;
    for await (const event of guardAnswer(events, tool => tool !== name, { kind: 'prepare', action: name }, { auditFailed: () => run.auditFailed, languageOf: userText })) {
      if (event.type === 'tool-result' && typeof event.output === 'object' && event.output !== null
        && 'kind' in event.output && event.output.kind === 'result' && 'value' in event.output
        && typeof event.output.value === 'object' && event.output.value !== null && 'code' in event.output.value) {
        const code = event.output.value.code;
        const korean = /[\uac00-\ud7a3]/u.test(userText);
        const candidates = 'candidateIds' in event.output.value ? event.output.value.candidateIds : undefined;
        if (code === 'ambiguous_token' && Array.isArray(candidates)) {
          clarification = korean
            ? `어떤 토큰을 사용하시겠어요? 다음 중 정확한 경로 하나를 알려 주세요:\n${candidates.join('\n')}\n거래는 준비되지 않았습니다.`
            : `Which token should I use? Reply with one exact candidate ID:\n${candidates.join('\n')}\nNo transaction was prepared.`;
        } else if (code === 'unknown_token') {
          const asset = mentionsIdentifier(userText, proposal.asset.value) ? ` "${proposal.asset.value}"` : '';
          clarification = korean
            ? `자산${asset}을(를) 지갑에서 찾지 못했습니다. 정확한 토큰 심볼 또는 경로를 포함해 요청을 다시 말씀해 주시겠어요? 거래는 준비되지 않았습니다.`
            : `The asset${asset} was not found in the wallet. Could you restate the request with the exact token symbol or path? No transaction was prepared.`;
        } else if (code === 'invalid_address') {
          const recipient = mentionsIdentifier(userText, proposal.recipient) ? ` "${proposal.recipient}"` : '';
          clarification = korean
            ? `받는 사람 또는 연락처${recipient}의 주소를 확인하지 못했습니다. 정확한 주소나 연락처를 포함해 요청을 다시 말씀해 주시겠어요? 거래는 준비되지 않았습니다.`
            : `The recipient or contact${recipient} could not be verified. Could you restate the request with the exact address or contact? No transaction was prepared.`;
        } else if (code === 'invalid_amount' || code === 'insufficient_balance') {
          // The amount is the only thing to fix: the next bare number replaces it, the rest of the request stands.
          const message = 'message' in event.output.value && typeof event.output.value.message === 'string'
            ? event.output.value.message.replace(/\p{Cc}+/gu, ' ').trim().slice(0, 200) : '';
          const detail = code === 'insufficient_balance' && message ? ` (${message})` : '';
          const shown = input.amount;
          clarification = code === 'insufficient_balance'
            ? korean ? `잔액이 부족해 ${shown} ${token}을(를) 준비하지 못했습니다${detail}. 수량만 더 작게 다시 알려 주세요(예: 0.5). 거래는 준비되지 않았습니다.`
              : `The balance is too low for ${shown} ${token}${detail}. Reply with just a smaller amount, for example 0.5. No transaction was prepared.`
            : korean ? `수량 "${shown}"은(는) 사용할 수 없습니다. 0보다 크고 ${token}의 소수 자릿수 이내인 숫자여야 합니다. 수량만 다시 알려 주세요. 거래는 준비되지 않았습니다.`
              : `"${shown}" is not a valid amount for ${token}. It must be a number above 0 within the token's decimals. Reply with just the amount. No transaction was prepared.`;
          if (!run.auditFailed && !run.signal.aborted) {
            onAmbiguousPreparation?.({ proposal, candidateIds: [], fix: 'amount', account: run.context.account, chainId: run.context.chainId });
          }
        }
      }
      if (event.type === 'text' && clarification && !run.auditFailed && !run.signal.aborted) onClarification?.(userText);
      yield event.type === 'text' && clarification && !run.auditFailed ? { ...event, delta: clarification } : event;
    }
  }

  /**
   * Reads the realm of a catalog action and returns it as a target when the index shows exactly the
   * function the catalog declares; undefined when it does not, `stopped` when the run ended first.
   */
  private async *verifyRealmAction(run: HarnessRun, action: RealmAction, id: string, completion: DoneEvent): AsyncGenerator<GenerateEvent, RealmTarget | 'stopped' | undefined> {
    const read = 'get_realm_info';
    const input = { path: action.path };
    yield { type: 'tool-call', id, name: read, input, invalid: false };
    // Only this code reads the index, whole: a big realm lists hundreds of functions.
    const output = await run.dispatch({ name: read, input }, { forCode: true });
    yield { type: 'tool-result', id, name: read, output: trimRealmIndex(output, name => name === action.func) };
    if (run.signal.aborted || run.auditFailed) {
      yield { ...completion, aborted: run.signal.aborted,
        warnings: run.auditFailed ? [...completion.warnings, 'Audit logging failed; transaction preparation was stopped.'] : completion.warnings };
      return 'stopped';
    }
    const checked = checkRealmAction(action, output);
    if (!checked.ok) return undefined;
    const declared = action.params ?? [];
    return { id: action.id, title: action.title, description: action.description, path: action.path, func: action.func,
      signature: checked.signature, params: checked.params,
      hints: Object.fromEntries(declared.flatMap(param => {
        const hint = [param.hint, param.choices && `one of ${param.choices.map(choice => choice.value).join(', ')}`].filter(Boolean).join('; ');
        return hint ? [[param.name, hint]] : [];
      })),
      choices: Object.fromEntries(declared.flatMap(param => param.choices ? [[param.name, param.choices.map(choice => ({ ...choice }))]] : [])),
      presets: Object.fromEntries(declared.flatMap(param => param.preset !== undefined ? [[param.name, param.preset]] : [])) };
  }

  /**
   * A request that names no realm: proposes the catalog action it asks for, checked against the
   * indexed signature. Nothing is prepared; the user's confirmation starts the usual call path.
   * `fallback`: when nothing fits, say nothing and return false so the caller answers instead.
   */
  private async *proposeRealmAction(text: string, options: AccountRunOptions, fallback = false): AsyncGenerator<GenerateEvent, boolean> {
    let completion = this.done(options.signal);
    const finish = function* (message: string): Generator<GenerateEvent> {
      yield { type: 'text', delta: message };
      yield { ...completion, aborted: options.signal.aborted, messages: [{ role: 'assistant', content: message }] };
    };
    // The entries whose keywords the user's words show: the only ones the model is asked about.
    let matching: RealmAction[] = [];
    // Nothing fits: say so, or as a fallback leave the answer to the caller. A fallback look is recorded only
    // when an entry was in question, so that a greeting is not reported as a miss.
    const none = function* (message: string, stage: NonNullable<TurnDiagnostic['realm']>): Generator<GenerateEvent, boolean> {
      if (options.diagnostics && (!fallback || matching.length > 0)) options.diagnostics.realm = stage;
      if (fallback) return false;
      yield* finish(message);
      return true;
    };
    const candidates = await this.realmCatalog!.find(text, { signal: options.signal });
    if (options.signal.aborted) { yield { ...completion, aborted: true }; return true; }
    let selection: Awaited<ReturnType<typeof selectRealmActions>> | undefined;
    try {
      matching = candidates.filter(candidate => keywordEvidence(candidate, text));
      selection = matching.length ? await selectRealmActions(this.llm, text, matching, options) : undefined;
    } catch (error) {
      // A selection the model could not give is no match: a fallback look leaves the reply to the caller.
      if (!isAgentError(error, 'AGENT_REALM_SELECTION_INVALID')) throw error;
      return yield* none(realmActionUnclear(text), 'unclear');
    }
    if (selection) completion = { ...completion, metrics: selection.metrics, warnings: selection.warnings };
    if (selection?.aborted || options.signal.aborted) { yield { ...completion, aborted: true }; return true; }
    if (!selection?.actions.length) return yield* none(noRealmActionFound(text), 'not_found');
    // A pick that another pick needs first is covered by that pick's chain.
    const asked = selection.actions.filter(action => !selection!.actions.some(other => other.needs === action.id));
    // What the user asked for must show in their words (the entry's keywords: only such entries reach the model), and a second look at the
    // action alone must agree: a model that matched on a shared token ("swap GNOT" and "unwrap wGNOT") is not trusted.
    const picks: RealmAction[] = [];
    for (const action of asked) {
      const fit = await realmActionFits(this.llm, text, action, options);
      if (fit.aborted || options.signal.aborted) { yield { ...completion, aborted: true }; return true; }
      completion = { ...completion, metrics: { ...completion.metrics, totalMs: completion.metrics.totalMs + fit.metrics.totalMs } };
      if (fit.fits) picks.push(action);
    }
    if (!picks.length) return yield* none(noRealmActionFound(text), 'rejected');
    const run = await this.harness.startRun({ account: options.account, chainId: this.chainId, operationId: this.operationId('lookup'),
      scope: 'read-only', purpose: 'mainnet-read', signal: options.signal, budget: options.budget });
    try {
      const read = 'get_realm_info';
      if (!run.tools.some(definition => definition.name === read)) return yield* none(realmActionUnverified(text), 'unverified');
      const targets: RealmTarget[] = [];
      for (const [index, action] of picks.entries()) {
        const id = `${run.operationId}:realm-index:${index}`;
        // A chain is proposed whole or not at all: both steps must check out on chain.
        const first = action.needs === undefined ? undefined : await this.realmCatalog!.resolve(action.needs);
        if (action.needs !== undefined && !first) continue;
        const head = yield* this.verifyRealmAction(run, first ?? action, id, completion);
        if (head === 'stopped') return true;
        if (!head) continue;
        if (first) {
          const last = yield* this.verifyRealmAction(run, action, `${id}:next`, completion);
          if (last === 'stopped') return true;
          if (!last) continue;
          head.next = last;
          head.chain = { index: 1, steps: MAX_CHAIN_STEPS };
          last.chain = { index: 2, steps: MAX_CHAIN_STEPS };
        }
        targets.push(head);
      }
      if (!targets.length) return yield* none(realmActionUnverified(text), 'unverified');
      options.onRealmProposal?.({ request: text, targets, confirmed: false, account: options.account, chainId: this.chainId });
      if (options.diagnostics) options.diagnostics.realm = 'proposed';
      yield* finish(renderRealmProposal(text, targets));
      return true;
    } catch (error) {
      if (!run.signal.aborted) throw error;
      yield { ...completion, aborted: true };
      return true;
    } finally { run.close(); }
  }

  /** The host allows a catalog action to be proposed in this run. */
  private realmFallbackAllowed(options: RunOptions): boolean {
    return !!(this.realmCatalog && options.account && options.allowTransactionPreparation && options.allowRealmCalls
      && this.wallet?.callRealm && this.onAction);
  }

  /** The user's words with the host's token aliases ("그노트") read as the symbol the wallet knows. */
  private aliased(text: string): string {
    return this.aliasPattern ? text.replace(this.aliasPattern, word => this.aliases[word.toLowerCase()] ?? word) : text;
  }

  /** The wallet symbol a short reply names on its own ("GNOT", "GNOT로"), as the wallet lists it. */
  private symbolReply(text: string): string | undefined {
    const word = /^\s*([\p{L}\p{N}._-]+?)(?:을|를|이|가|로|으로|요)?\s*[.!]*\s*$/u.exec(text)?.[1];
    return word === undefined ? undefined : this.tokenSymbols.find(symbol => symbol.toLowerCase() === word.toLowerCase());
  }

  /**
   * The request that was asked "which token?" about, written again with the symbol the user now named, or
   * undefined when this is no such reply. It then goes through every check as if typed in one go:
   * - the user had written a word the wallet does not know ("gnote"): the symbol takes its place, so the
   *   amount still has to stand next to the token it is for. The word is the one the parser reported or,
   *   when the model asked on its own, the one word beside the amount that is no symbol and no plain word;
   * - the user had written no token: the symbol is put after the one number the request has, since that is
   *   the amount the question was about. No number or several, or a token already named, is not restated.
   */
  private restateAsset(pending: PendingClarification | undefined, reply: string): string | undefined {
    if (pending?.slot !== 'asset') return undefined;
    const symbol = this.symbolReply(reply);
    if (symbol === undefined) return undefined;
    const prior = this.aliased(pending.text);
    const standalone = (word: string) => new RegExp(String.raw`(?<![\p{L}\p{N}._:/-])${escapeRegExp(word)}(?=$|[^\p{L}\p{N}_/]|\p{Script=Hangul})`, 'iu');
    if (pending.assetWord !== undefined) {
      const word = standalone(pending.assetWord);
      return word.test(prior) ? prior.replace(word, symbol) : undefined;
    }
    if (this.tokenSymbols.some(name => standalone(name).test(prior))) return undefined;
    const numbers = [...prior.matchAll(STANDALONE_NUMBER)];
    if (numbers.length !== 1) return undefined;
    const written = WORD_BESIDE_AMOUNT.flatMap(pattern => [...prior.matchAll(pattern)].map(match => match.indices![1]!))
      .filter(([from, to]) => !NOT_A_TOKEN.test(prior.slice(from, to)));
    if (written.length === 1) return `${prior.slice(0, written[0][0])}${symbol}${prior.slice(written[0][1])}`;
    const start = numbers[0].index;
    const end = start + numbers[0][0].length;
    // "1개" reads "GNOT 1개", "1" reads "1 GNOT": the shapes the amount check accepts.
    return prior.startsWith('개', end) ? `${prior.slice(0, start)}${symbol} ${prior.slice(start)}` : `${prior.slice(0, end)} ${symbol}${prior.slice(end)}`;
  }

  /** Chat is told a swap is not refused when the host takes it, so a question about swapping is explained. */
  private swapChatInstruction(): string {
    return `${ANSWER_INSTRUCTIONS.chat.replace('(swap, stake', '(stake')} A token swap is not refused: when the user asks for one, the app's swap screen opens. Explain a question about swapping as that.`;
  }

  /**
   * Hands a requested swap to the host. False when the words ask for no single swap that the host can
   * take, so the caller goes on; true once the turn is answered (opened, asked about, or failed).
   */
  private async *offerSwap(text: string, options: RunOptions): AsyncGenerator<GenerateEvent, boolean> {
    const swap = this.swap;
    // A realm the user wrote is that user's choice: the realm call flow reads it, the swap screen is not offered instead.
    const onAction = this.onAction;
    if (!swap || !onAction || !options.allowTransactionPreparation || realmPaths(text).length > 0) return false;
    const planned = await planSwap(this.llm, text, { ...options, tokens: swap.tokens ?? this.tokenSymbols });
    if (planned.aborted || options.signal.aborted) { yield { ...this.done(options.signal), aborted: true }; return true; }
    const { outcome } = planned;
    if (outcome.kind === 'none') return false;
    const say = (message: string): GenerateEvent[] => [
      { type: 'text', delta: message },
      { ...this.done(options.signal), metrics: planned.metrics, warnings: planned.warnings, messages: [{ role: 'assistant', content: message }] },
    ];
    if (outcome.kind === 'ask') {
      if (options.diagnostics) options.diagnostics.swap = 'asked';
      yield* say(swapQuestion(text, outcome.reason, swap.tokens ?? this.tokenSymbols));
      return true;
    }
    try {
      await onAction({ kind: 'handoff', component: 'swap', provider: swap.provider ?? 'GnoSwap', request: outcome.request }, { signal: options.signal });
    } catch {
      if (options.diagnostics) options.diagnostics.swap = 'failed';
      yield* say(swapUnavailable(text));
      return true;
    }
    if (options.diagnostics) options.diagnostics.swap = 'opened';
    yield* say(renderSwapHandoff(text, outcome.request, swap.provider));
    return true;
  }

  /** Prepares one call to a function the user named, or to the catalog function the user confirmed. */
  private async *prepareRealmCall(settings: AnswerSettings, options: AccountRunOptions): AsyncGenerator<GenerateEvent> {
    const fixed = options.confirmedRealm;
    const text = fixed?.text ?? this.userText(settings);
    const korean = /[\uac00-\ud7a3]/u.test(text);
    let completion = this.done(options.signal);
    const say = function* (english: string, hangul: string): Generator<GenerateEvent> {
      const message = korean ? hangul : english;
      yield { type: 'text', delta: message };
      yield { ...completion, aborted: options.signal.aborted, messages: [{ role: 'assistant', content: message }] };
    };
    // A confirmed target stays pending while its values are missing.
    const keepConfirmed = () => {
      if (fixed && options.diagnostics) options.diagnostics.realm = 'asked_values';
      if (fixed) options.onRealmProposal?.({ request: text, targets: [fixed.target], confirmed: true, account: options.account, chainId: this.chainId });
    };
    const tools: Record<string, WalletTool> = this.wallet && this.onAction ? createWalletTools({ sdk: this.wallet, chainId: this.chainId,
      account: options.account, contacts: [], userText: text, onAction: this.onAction,
      confirmedRealm: fixed && { path: fixed.target.path, func: fixed.target.func, choices: fixed.target.choices, presets: fixed.target.presets } }) : {};
    if (!options.allowTransactionPreparation || !options.allowRealmCalls || !Object.hasOwn(tools, ToolName.CallRealm)) {
      yield { type: 'text', delta: korean ? '이 실행에서는 Realm 함수 호출이 허용되지 않았습니다. 거래는 준비되지 않았습니다.'
        : 'Realm function calls are not enabled for this run. No transaction was prepared.' };
      yield completion;
      return;
    }
    if (!fixed && this.realmCatalog && realmPaths(text).length === 0) {
      yield* this.proposeRealmAction(text, options);
      return;
    }
    const paths = fixed ? [fixed.target.path] : realmPaths(text);
    if (paths.length !== 1) {
      yield* say('Which realm function should I call? Include exactly one gno.land/r/... path and the function name. No transaction was prepared.',
        '어떤 Realm 함수를 호출할까요? gno.land/r/... 경로 하나와 함수 이름을 함께 알려 주세요. 거래는 준비되지 않았습니다.');
      return;
    }
    const [path] = paths;
    const run = await this.harness.startRun({ account: options.account, chainId: this.chainId, operationId: `call-${++this.runs}`,
      scope: 'prepare-wallet', purpose: 'mainnet-read', walletTools: { [ToolName.CallRealm]: tools[ToolName.CallRealm] },
      signal: options.signal, budget: options.budget });
    try {
      const read = 'get_realm_info';
      if (!run.tools.some(definition => definition.name === read)) {
        yield* say('Realm functions cannot be looked up here, so no call was prepared.',
          'Realm 함수 정보를 조회할 수 없어 호출을 준비하지 않았습니다.');
        return;
      }
      const readId = `${run.operationId}:realm-index`;
      yield { type: 'tool-call', id: readId, name: read, input: { path }, invalid: false };
      // Only this code reads the index, whole; the model later sees the text and the function's parameters, not the index.
      const output = await run.dispatch({ name: read, input: { path } }, { forCode: true });
      yield { type: 'tool-result', id: readId, name: read, output: trimRealmIndex(output, name => fixed ? name === fixed.target.func : functionMentioned(text, name)) };
      if (run.signal.aborted || run.auditFailed) {
        yield { ...completion, aborted: run.signal.aborted,
          warnings: run.auditFailed ? ['Audit logging failed; transaction preparation was stopped.'] : [] };
        return;
      }
      const info = realmInfoSchema.safeParse(output);
      if (!info.success || info.data.value.untrustedData.path !== path) {
        yield* say(`The functions of ${path} could not be verified. No transaction was prepared.`,
          `${path}의 함수 정보를 확인하지 못했습니다. 거래는 준비되지 않았습니다.`);
        return;
      }
      const functions = info.data.value.untrustedData.functions ?? [];
      const named = fixed ? functions.filter(fn => fn.name === fixed.target.func && fn.signature === fixed.target.signature) : namedFunctions(text, functions);
      if (fixed && named.length !== 1) {
        if (options.diagnostics) options.diagnostics.realm = 'changed';
        yield* say(realmActionChanged(text), realmActionChanged(text));
        return;
      }
      if (named.length !== 1) {
        const names = named.length ? named.map(fn => fn.name)
          : functions.filter(fn => parseCrossingFunction(fn.name, fn.signature)).map(fn => fn.name).slice(0, 10);
        const list = names.join(', ') || (korean ? '없음' : 'none');
        yield* named.length
          ? say(`Which function should I call: ${list}? No transaction was prepared.`, `어떤 함수를 호출할까요: ${list}? 거래는 준비되지 않았습니다.`)
          : say(`Which function of ${path} should I call? Callable functions: ${list}. No transaction was prepared.`,
            `${path}의 어떤 함수를 호출할까요? 호출 가능한 함수: ${list}. 거래는 준비되지 않았습니다.`);
        return;
      }
      const target = parseCrossingFunction(named[0].name, named[0].signature);
      if (!target) {
        yield* say(`${named[0].name} cannot be called here. Only functions whose first parameter is \`cur realm\` and whose other parameters are string, address, bool or integer types are supported. No transaction was prepared.`,
          `${named[0].name} 함수는 호출할 수 없습니다. 첫 파라미터가 \`cur realm\`이고 나머지가 string, address, bool, 정수 타입인 함수만 지원합니다. 거래는 준비되지 않았습니다.`);
        return;
      }
      const args: RealmCallArgument[] = [];
      const presets = fixed?.target.presets ?? {};
      // The user gives the parameters the catalog does not set.
      const free = target.params.filter(param => !Object.hasOwn(presets, param.name));
      const given = new Map<string, string>();
      if (free.length) {
        const restate = (failed: typeof free = free, understood: readonly string[] = []) => {
          keepConfirmed();
          const list = parameterList(failed, fixed?.target.hints);
          const integers = failed.some(param => /^u?int/.test(param.type));
          const known = understood.join(', ');
          // A confirmed call stays pending: its reply may be just the missing values. Otherwise the whole call is written again.
          return say(
            `${known ? `I understood ${known}. ` : ''}${fixed ? `Still needed: ${list}. Please reply with just the value${failed.length > 1 ? 's' : ''}.` : `Please restate the whole call, including a value for: ${list}.`}${integers ? ' Write integers as plain base-unit digits.' : ''} No transaction was prepared.`,
            `${known ? `${known}(으)로 이해했습니다. ` : ''}${fixed ? `아직 필요한 값: ${list}. 값만 알려 주세요.` : `전체 호출을 다시 요청해 주세요. 다음 값을 포함해야 합니다: ${list}.`}${integers ? ' 정수는 구분 기호 없이 기본 단위로 적어 주세요.' : ''} 거래는 준비되지 않았습니다.`);
        };
        let planned: RealmArgumentsPlanning;
        try {
          planned = await proposeRealmArguments(this.llm, text, { path, func: target.name, params: free }, options,
            fixed && { title: fixed.target.title, hints: fixed.target.hints, choices: fixed.target.choices });
        } catch (error) {
          if (!isAgentError(error, 'AGENT_REALM_ARGUMENTS_INVALID')) throw error;
          yield* restate();
          return;
        }
        completion = { ...completion, metrics: planned.metrics, warnings: planned.warnings };
        if (planned.aborted || run.signal.aborted) { yield { ...completion, aborted: true }; return; }
        if (planned.value.kind === 'clarification') {
          // For a confirmed function the question is code-written, naming every parameter with its hint.
          if (fixed) { yield* restate(); return; }
          yield* say(planned.value.question, planned.value.question);
          return;
        }
        const failed: typeof free = [];
        const understood: string[] = [];
        for (const param of free) {
          const raw = planned.value.args[param.name];
          const choices = fixed?.target.choices[param.name];
          // A closed set takes only its own values, whichever of their aliases the model wrote.
          const value = raw === undefined ? undefined : choices ? resolveChoice(raw, choices) : canonicalArgument(param.type, raw);
          // A value counts only as the user wrote it; the model may not fill or reformat one.
          const written = value !== undefined && (choices ? choiceMentioned(text, choices, value) : argumentMentioned(text, param.type, value));
          if (value === undefined || !written) { failed.push(param); continue; }
          given.set(param.name, value);
          understood.push(`${param.name} = ${value}`);
        }
        if (failed.length) { yield* restate(failed, understood); return; }
      }
      for (const param of target.params) args.push({ ...param, value: Object.hasOwn(presets, param.name) ? presets[param.name] : given.get(param.name)! });
      const name = ToolName.CallRealm;
      const id = `${run.operationId}:${name}`;
      const input = { path, func: target.name, args };
      const events = (async function* (): AsyncGenerator<GenerateEvent> {
        yield { type: 'tool-call', id, name, input, invalid: false };
        const output = await run.dispatch({ name, input });
        yield { type: 'tool-result', id, name, output };
        yield { ...completion, aborted: run.signal.aborted };
      })();
      // The next step of a chain is offered only once this one is prepared, and only with its own confirmation.
      const next = fixed?.target.next;
      let prepared = false;
      for await (const event of guardAnswer(events, tool => tool !== name, { kind: 'prepare', action: name }, { auditFailed: () => run.auditFailed, languageOf: text })) {
        if (event.type === 'tool-result' && event.name === name && isPreparedResult(event.output)) prepared = true;
        if (event.type === 'done' && prepared && next && !event.aborted && !run.auditFailed) {
          options.onRealmProposal?.({ request: text, targets: [next], confirmed: false, account: options.account, chainId: this.chainId });
          yield { type: 'text', delta: `\n\n${renderNextStep(text, next)}` };
        }
        yield event;
      }
    } catch (error) {
      if (!run.signal.aborted) throw error;
      yield { ...completion, aborted: true };
    } finally { run.close(); }
  }

  private async *answerLookups(intent: Extract<RequestIntent, { kind: 'lookup' }>, settings: AnswerSettings, options: AccountRunOptions, activeAccount?: string): AsyncGenerator<GenerateEvent> {
    const other = intent.requests.find(request => request.target === 'other');
    const walletTools = this.wallet && this.onAction && other && options.account === activeAccount
      ? Object.fromEntries(Object.entries(createWalletTools({ sdk: this.wallet, chainId: this.chainId, account: options.account, contacts: [], userText: this.userText(settings), onAction: this.onAction })).filter(([, tool]) => tool.effect === 'read')) : {};
    const run = await this.harness.startRun({ account: options.account, chainId: this.chainId, operationId: this.operationId('lookup'),
      scope: 'read-only', purpose: 'mainnet-read', walletTools, signal: options.signal, budget: options.budget });
    try {
      const hidden = new Set([...onblocBalanceAdapter.toolNames, ...this.balanceAdapter.toolNames]);
      const catalog = run.tools.filter(tool => !hidden.has(tool.name));
      const query = other?.query;
      if (query && options.diagnostics) {
        options.diagnostics.catalogTools = catalog.length;
        if (!catalog.length) options.diagnostics.selection = 'catalog_empty';
      }
      let selection: LookupToolSelection | undefined;
      try {
        selection = query ? await selectLookupTools(this.llm, query, catalog,
          { signal: run.signal, contextTokens: options.contextTokens, diagnostics: options.diagnostics }) : undefined;
      } catch (error) {
        // A selection the model could not give is no selection: the lookup says it could not be completed.
        if (!isAgentError(error, 'AGENT_LOOKUP_TOOLS_INVALID')) throw error;
        if (options.diagnostics) options.diagnostics.selection = 'selection_invalid';
        selection = { aborted: false, toolNames: [], metrics: { totalMs: 0, ttftMs: null, outputTokens: 0 }, warnings: [] };
      }
      if (selection?.aborted || run.signal.aborted) {
        if (options.diagnostics) options.diagnostics.aborted = true;
        yield { ...this.done(run.signal), warnings: selection?.warnings ?? [] };
        return;
      }
      const evidence = realmEvidence(this.userText(settings), run, query);
      let realmPath = query && catalog.some(tool => tool.name === 'get_realm_info') ? evidence.requestedPath() : undefined;
      if (realmPath && query && !selection?.toolNames.includes('get_realm_info') && catalog.some(tool => tool.name === 'get_realm_source')) {
        const names = new Set(['get_realm_info', 'get_realm_source', ...(selection?.toolNames ?? [])]);
        const fit = await verifyLookupTools(this.llm, query, catalog.filter(tool => names.has(tool.name)),
          { signal: run.signal, contextTokens: options.contextTokens });
        if (fit.aborted || run.signal.aborted) {
          if (options.diagnostics) options.diagnostics.aborted = true;
          yield { ...this.done(run.signal), warnings: fit.warnings };
          return;
        }
        if (options.diagnostics) options.diagnostics.selection = fit.toolNames.length ? 'selected' : 'fit_rejected';
        const prior = selection;
        selection = { ...fit, metrics: { ...fit.metrics, totalMs: (prior?.metrics.totalMs ?? 0) + fit.metrics.totalMs,
          outputTokens: prior?.metrics.outputTokens !== undefined && fit.metrics.outputTokens !== undefined
            ? prior.metrics.outputTokens + fit.metrics.outputTokens : undefined },
          warnings: [...(prior?.warnings ?? []), ...fit.warnings] };
        if (!fit.toolNames.length) realmPath = undefined;
      }
      if (selection && !selection.aborted && options.diagnostics) {
        options.diagnostics.selectedTools = selection.toolNames.length;
        options.diagnostics.selectionMs = selection.metrics.totalMs;
      }
      const requiredReads = realmPath
        ? ['get_realm_info', ...(selection?.toolNames ?? []).filter(name => name !== 'get_realm_info' && name !== 'get_realm_source')]
        : selection && !selection.aborted ? selection.toolNames : [];
      const definition = !realmPath && requiredReads.length === 1 ? catalog.find(tool => tool.name === requiredReads[0]) : undefined;
      const schema = definition && 'jsonSchema' in definition ? definition.jsonSchema : undefined;
      const directRead = schema?.type === 'object' && schema.additionalProperties === false
        && Object.keys(schema.properties ?? {}).length === 0 && !(schema.required?.length)
        && Object.keys(schema).every(key => ['type', 'properties', 'required', 'additionalProperties', 'title', 'description', '$schema'].includes(key))
        ? definition?.name : undefined;
      const completion = { explanation: 'pending' as 'pending' | 'complete' | 'incomplete' };
      const remainingReads = requiredReads.filter(name => name !== directRead && !(realmPath && name === 'get_realm_info'));
      const remaining = this.lookupEvents(intent, settings,
        { ...options, onBalanceReferent: options.account === activeAccount ? options.onBalanceReferent : undefined },
        run, remainingReads, hidden, evidence, selection, completion, realmPath || undefined);
      const failed = { ...this.done(options.signal), metrics: selection?.metrics ?? this.done(options.signal).metrics, warnings: selection?.warnings ?? [] };
      const events = (async function* (): AsyncGenerator<GenerateEvent> {
        let rejectedCall = false;
        try {
          if (directRead && run.canStartStep()) {
            const id = `${run.operationId}:read`;
            const input = {};
            yield { type: 'tool-call', id, name: directRead, input, invalid: false };
            const output = await run.dispatch({ name: directRead, input });
            evidence.observe(directRead, input, output);
            yield { type: 'tool-result', id, name: directRead, output };
          }
          for await (const event of remaining) {
            if (event.type === 'tool-error' || event.type === 'tool-call' && event.invalid) rejectedCall = true;
            yield event;
          }
        } catch (error) {
          if (!ToolChoiceViolationError.isInstance(error) || rejectedCall || options.signal.aborted) throw error;
          yield { type: 'tool-error', id: `${run.operationId}:model`, name: requiredReads[0] ?? 'lookup', error: 'The model did not call the required read tool.' };
          yield failed;
        }
      })();
      yield* guardAnswer(events, () => true, intent,
        { requiredReads, userText: this.userText(settings), evidence, account: options.account, auditFailed: () => run.auditFailed,
          explanationComplete: () => completion.explanation === 'complete' });
    } finally { run.close(); }
  }

  private async *lookupEvents(intent: Extract<RequestIntent, { kind: 'lookup' }>, settings: AnswerSettings, options: RunOptions,
    run: HarnessRun, requiredReads: readonly string[], hidden: ReadonlySet<string>, evidence: RealmEvidence,
    selection: LookupToolSelection | undefined, completion: { explanation: 'pending' | 'complete' | 'incomplete' },
    realmPath?: string): AsyncGenerator<GenerateEvent> {
    let done = this.done(run.signal);
    let outputTokens = selection?.metrics.outputTokens ?? (selection ? undefined : 0);
    const warnings = [...(selection?.warnings ?? [])];
    const record = (event: DoneEvent) => {
      done = event;
      outputTokens = outputTokens !== undefined && event.metrics.outputTokens !== undefined ? outputTokens + event.metrics.outputTokens : undefined;
      warnings.push(...event.warnings);
    };
    let index = 0;
    for (const request of intent.requests) {
      if (request.target !== 'balance' || run.signal.aborted) continue;
      const id = `${run.operationId}:balance-${++index}`;
      yield { type: 'tool-call', id, name: balanceToolDefinition.name, input: request.request, invalid: false };
      const output = await this.balanceDecision(run, request.request);
      yield { type: 'tool-result', id, name: balanceToolDefinition.name, output };
      if (intent.requests.length === 1 && request.request.kind === 'one' && output.kind === 'result'
        && !run.auditFailed && !run.signal.aborted
        && mentionsIdentifier(this.userText(settings), request.request.asset.value, request.request.asset.kind === 'id')) {
        const result = balanceResultSchema.safeParse(output.value);
        if (result.success && result.data.status === 'complete') {
          const { kind, assetId, decimals } = result.data.assets[0];
          options.onBalanceReferent?.({ request: request.request.asset, kind, assetId, decimals });
        }
      }
    }
    if (realmPath && run.canStartStep()) {
      const name = 'get_realm_info';
      const input = { path: realmPath };
      const id = `${run.operationId}:realm-index`;
      yield { type: 'tool-call', id, name, input, invalid: false };
      const output = await run.dispatch({ name, input });
      evidence.observe(name, input, output);
      yield { type: 'tool-result', id, name, output };
    }
    if (requiredReads.length && run.canStartStep()) {
      const completed = new Set<string>();
      const loop = this.createLoop(run, settings, options, {
        hideTools: new Set(run.tools.filter(tool => hidden.has(tool.name) || !requiredReads.includes(tool.name)).map(tool => tool.name)),
        evidence: realmPath ? { ...evidence, selected: () => false } : evidence,
        nextTool: () => requiredReads.find(name => !completed.has(name)),
        stopAfterResult: (name, decision) => {
          if (decision.kind === 'result' && !(typeof decision.value === 'object' && decision.value !== null && 'status' in decision.value && decision.value.status === 'error')) completed.add(name);
          return requiredReads.every(name => completed.has(name));
        },
      });
      try {
        for await (const event of this.llm.generate({ ...settings, tools: undefined, outputSchema: undefined,
          system: [settings.system ?? this.prompt(), `Obtain fresh results from every required read: ${requiredReads.join(', ')}. Unrelated reads do not complete this task.`].join('\n\n'),
        }, { ...llmOptions(options), loop })) {
          if (event.type === 'done') record(event);
          else if (event.type !== 'text') yield event;
        }
      } catch (error) {
        // A model that does not make the call it was told to make leaves the lookup incomplete;
        // the guard reports that. Any other failure still fails the run.
        if (options.signal.aborted || !(error instanceof Error) || error.name !== 'AI_ToolChoiceViolationError') throw error;
        warnings.push(`The required lookup did not run: ${error.message}`);
      }
    }
    if (intent.explanation && !done.aborted && !options.signal.aborted) {
      try {
        for await (const event of this.llm.generate({ ...settings, messages: [{ role: 'user', content: intent.explanation }], tools: undefined, outputSchema: undefined,
          system: [settings.system ?? this.prompt(), 'Answer only the conceptual question. Current facts are rendered separately; do not claim balances, source implementation details, or wallet actions.'].join('\n\n'),
        }, { signal: options.signal, contextTokens: options.contextTokens })) {
          if (event.type === 'done') {
            record(event);
            completion.explanation = !event.aborted && event.finishReason === 'stop' ? 'complete' : 'incomplete';
          } else yield event;
        }
      } catch (error) {
        if (options.signal.aborted) throw error;
        completion.explanation = 'incomplete';
        warnings.push(`The requested explanation failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (completion.explanation === 'pending') completion.explanation = 'incomplete';
    yield { ...done, aborted: done.aborted || options.signal.aborted, warnings, metrics: { ...done.metrics, outputTokens } };
  }

  private async balanceDecision(run: HarnessRun, request: BalanceRequest): Promise<Decision> {
    const value = await readBalance(run, request, { account: run.context.account, chainId: run.context.chainId, adapter: this.balanceAdapter });
    return { kind: 'result', value, ...(run.auditFailed ? { auditFailed: true as const } : {}) };
  }

  private createLoop(run: HarnessRun, settings: AnswerSettings, options: RunOptions, policy: {
    hideTools: ReadonlySet<string>;
    evidence?: RealmEvidence;
    stopAfterResult(name: string, decision: Decision): boolean;
    nextTool(): string | undefined;
  }): ToolLoop {
    const sdk = createAiSdkRun({ run, maxOutputTokens: settings.maxOutputTokens ?? 512, budget: { kind: 'local' },
      contextWindow: options.contextTokens, onContextCompacted: options.onContextCompacted,
      estimateInputTokens: ({ instructions, messages, tools }) => estimateContextInput([instructions, messages, tools]),
      hideTools: policy.hideTools, evidence: policy.evidence, stopAfterResult: policy.stopAfterResult, onInterrupt: () => run.close(),
    });
    return { options: { ...sdk, prepareStep: async input => {
      const step = await sdk.prepareStep(input);
      const name = policy.nextTool();
      return name ? { ...step, activeTools: [name], toolChoice: { type: 'tool', toolName: name } } : step;
    } }, close: run.close };
  }

  private prompt() {
    return buildWalletPrompt({ approvals: this.wallet?.getAllowances !== undefined });
  }

  private userText(settings: AnswerSettings) {
    const last = settings.messages.at(-1);
    return last?.role === 'user' ? typeof last.content === 'string' ? last.content : last.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n') : '';
  }

  private done(signal?: AbortSignal): DoneEvent {
    return { type: 'done', aborted: signal?.aborted === true, finishReason: 'stop', warnings: [], messages: [], metrics: { totalMs: 0, ttftMs: null, outputTokens: 0 } };
  }
}
