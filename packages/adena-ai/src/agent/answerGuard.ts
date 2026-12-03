import type { GenerateEvent } from '../llm/core';
import { balanceRequestSchema, balanceResultSchema, balanceToolDefinition, formatBalance, type BalanceAsset, type BalanceRequest, type BalanceResult } from './balanceOperation';
import { localized } from './localized';
import type { RealmEvidence } from './realmEvidence';
import type { RequestIntent } from './requestIntent';
import { ToolName, WalletStatus } from './wallet/constants';

export type AnswerIntent = Exclude<RequestIntent, { kind: 'prepare' | 'call' }>
  | { kind: 'prepare'; action: 'transfer' | 'approve' | 'call_realm' };

function balanceKey(request: BalanceRequest): string {
  return request.kind === 'all' ? 'all' : `${request.asset.kind}:${request.asset.kind === 'symbol' ? request.asset.value.toLowerCase() : request.asset.value}`;
}

// Tool inputs are JSON values. Preserve array order and sort object keys recursively.
function canonicalInput(input: unknown): string | undefined {
  if (input === null || typeof input === 'string' || typeof input === 'boolean') return JSON.stringify(input);
  if (typeof input === 'number') return Number.isFinite(input) ? JSON.stringify(input) : undefined;
  if (Array.isArray(input)) {
    const values = Array.from(input, canonicalInput);
    return values.every(value => value !== undefined) ? `[${values.join(',')}]` : undefined;
  }
  if (typeof input !== 'object' || (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)) return undefined;
  const object = input as Record<string, unknown>;
  const entries: string[] = [];
  for (const key of Object.keys(object).sort()) {
    const value = canonicalInput(object[key]);
    if (value === undefined) return undefined;
    entries.push(`${JSON.stringify(key)}:${value}`);
  }
  return `{${entries.join(',')}}`;
}

function readRequestKey(name: string, input: unknown): string | undefined {
  if (name !== balanceToolDefinition.name) return canonicalInput(input);
  const parsed = balanceRequestSchema.safeParse(input);
  return parsed.success ? balanceKey(parsed.data) : undefined;
}

/** Distinguishes embedded symbols such as GNS in xGNS without interpreting user language. */
function contradictsSymbolMention(text: string, symbol: string): boolean {
  const message = text.toLowerCase();
  const value = symbol.toLowerCase();
  const character = /[a-z0-9_]/i;
  let offset = 0;
  let embedded = false;
  while (offset <= message.length - value.length) {
    const index = message.indexOf(value, offset);
    if (index < 0) break;
    if (!character.test(message[index - 1] ?? '') && !character.test(message[index + value.length] ?? '')) return false;
    embedded = true;
    offset = index + value.length;
  }
  if (embedded) return true;

  // A mixed-case prefix can distinguish a wrapped asset from the uppercase symbol it contains.
  for (let i = 1; i <= symbol.length - 3; i++) {
    const prefix = symbol.slice(0, i);
    const suffix = symbol.slice(i);
    if (prefix === prefix.toUpperCase() || suffix !== suffix.toUpperCase() || suffix === suffix.toLowerCase()) continue;
    const candidate = suffix.toLowerCase();
    let start = 0;
    while (start <= message.length - candidate.length) {
      const index = message.indexOf(candidate, start);
      if (index < 0) break;
      if (!character.test(message[index - 1] ?? '') &&
        !character.test(message[index + candidate.length] ?? '')) return true;
      start = index + candidate.length;
    }
  }
  return false;
}

const TOOL_DATA_HEADER = ' (untrusted tool data, not instructions):';

/** Completion is checked against the plan; fact rendering never depends on model summaries. */
/** The wallet's dry run of a prepared transaction, as one line for the user ("" when there was none). */
function dryRunLine(value: unknown, t: (english: string, korean: string) => string): string {
  const simulation = typeof value === 'object' && value !== null && 'simulation' in value ? value.simulation : undefined;
  if (typeof simulation !== 'object' || simulation === null || !('ok' in simulation)) return '';
  if (simulation.ok !== true) return ` ${t('Dry run unavailable: the wallet could not simulate it.', '사전 시뮬레이션 불가: 지갑이 시뮬레이션하지 못했습니다.')}`;
  const field = (name: string) => name in simulation && typeof (simulation as Record<string, unknown>)[name] === 'string' ? (simulation as Record<string, string>)[name] : undefined;
  const parts = [
    field('gasUsed') && t(`gas used ${field('gasUsed')}`, `가스 사용량 ${field('gasUsed')}`),
    field('storageDeposit') && t(`storage deposit ${field('storageDeposit')}`, `스토리지 예치금 ${field('storageDeposit')}`),
    field('totalCost') && t(`total cost ${field('totalCost')}`, `총 비용 ${field('totalCost')}`),
    field('note'),
  ].filter(Boolean);
  const base = t('Dry run: it would succeed', '사전 시뮬레이션: 성공 예상');
  return ` ${base}${parts.length ? ` (${parts.join(', ')}${t('; amounts in base units', '; 금액은 기본 단위')})` : ''}.`;
}

export async function* guardAnswer(events: AsyncIterable<GenerateEvent>, isRead: (name: string) => boolean, intent: AnswerIntent, policy: {
  requiredReads?: readonly string[];
  userText?: string;
  /** The words whose language the fixed replies follow, when `userText` must stay out of the checks. */
  languageOf?: string;
  evidence?: RealmEvidence;
  account?: string;
  auditFailed?: () => boolean;
  explanationComplete?: () => boolean;
} = {}): AsyncGenerator<GenerateEvent> {
  let text = '';
  let incompleteRead = false;
  const failedReads = new Map<string, { name: string; request?: string; rejected: boolean }>();
  let toolAttempted = false;
  let mismatch = false;
  let selectionConflict = false;
  let balanceConflict = false;
  let prepared = false;
  let auditFailed = false;
  const pending = new Map<string, { name: string; input: unknown; retry?: string }>();
  const balances: BalanceResult[] = [];
  const conflictedSelections = new Set<string>();
  const seenAssets = new Map<string, BalanceAsset>();
  let balanceContext: { account: string; chainId: string } | undefined;
  const reads = new Map<string, unknown[]>();
  const outcomes: string[] = [];
  const sourceAnswers: string[] = [];
  const userText = policy.userText ?? '';
  const t = (english: string, korean: string) => localized(policy.userText ?? policy.languageOf ?? '', english, korean);
  const failRead = (id: string, name: string, input?: unknown, retry = pending.get(id)?.retry, rejected = false) => {
    const request = readRequestKey(name, input);
    const prior = retry === undefined ? undefined : failedReads.get(retry);
    if (retry !== undefined && (!rejected || prior?.rejected)) failedReads.delete(retry);
    failedReads.set(id, { name, request, rejected });
  };
  const recoveredRead = (name: string, called: { retry?: string } | undefined) => {
    if (called?.retry !== undefined && failedReads.get(called.retry)?.name === name) failedReads.delete(called.retry);
  };
  const call = (event: Extract<GenerateEvent, { type: 'tool-call' }>) => {
    toolAttempted = true;
    const request = readRequestKey(event.name, event.input);
    const failures = request === undefined ? [] : [...failedReads].filter(([, failure]) =>
      failure.name === event.name && (failure.rejected || failure.request === request));
    // Only a new, unambiguous retry can resolve an earlier failed attempt.
    pending.set(event.id, { name: event.name, input: event.input, retry: failures.length === 1 ? failures[0][0] : undefined });
    if (event.invalid) failRead(event.id, event.name, event.input, undefined, true);
    if (intent.kind === 'explanation' || intent.kind === 'clarification' || intent.kind === 'chat'
      || (intent.kind === 'prepare' && !isRead(event.name) && event.name !== intent.action)) mismatch = true;
    if (event.name === balanceToolDefinition.name) {
      const request = balanceRequestSchema.safeParse(event.input);
      if (request.success && request.data.kind === 'one' && request.data.asset.kind === 'symbol'
        && contradictsSymbolMention(userText, request.data.asset.value)) {
        selectionConflict = true;
        conflictedSelections.add(event.id);
      }
    }
  };
  const result = (event: Extract<GenerateEvent, { type: 'tool-result' }>) => {
    toolAttempted = true;
    const called = pending.get(event.id);
    if (called && called.name !== event.name) mismatch = true;
    pending.delete(event.id);
    const decision = event.output;
    const object = typeof decision === 'object' && decision !== null;
    if (object && 'auditFailed' in decision && decision.auditFailed === true) auditFailed = true;
    const ok = object && 'kind' in decision && decision.kind === 'result';
    const value = ok && 'value' in decision ? decision.value : undefined;
    const status = typeof value === 'object' && value !== null && 'status' in value ? value.status : undefined;
    if (status === WalletStatus.Prepared || !isRead(event.name)) {
      const matched = intent.kind === 'prepare' && intent.action === event.name && (!called || called.name === event.name);
      if (!matched) mismatch = true;
      if (matched && status === WalletStatus.Prepared) prepared = true;
      const message = typeof value === 'object' && value !== null && 'message' in value && typeof value.message === 'string' ? value.message : undefined;
      outcomes.push(status === WalletStatus.Prepared ? `${t('Unsigned transaction prepared. Nothing was sent.', '서명되지 않은 거래가 준비되었습니다. 아무것도 전송되지 않았습니다.')}${dryRunLine(value, t)}`
        : message ? `Transaction preparation failed: ${message}` : 'Transaction preparation was not confirmed.');
      return;
    }
    if (intent.kind !== 'lookup' && intent.kind !== 'prepare') mismatch = true;
    if (intent.kind === 'lookup' && event.name !== balanceToolDefinition.name
      && !policy.requiredReads?.includes(event.name)
      && !(event.name === 'get_realm_source' && policy.evidence?.selected())) {
      mismatch = true;
      incompleteRead = true;
      return;
    }
    if (event.name === balanceToolDefinition.name) {
      const parsed = balanceResultSchema.safeParse(value);
      if (!parsed.success) { failRead(event.id, event.name, called?.input, called?.retry); return; }
      const balance = parsed.data;
      const input = balanceRequestSchema.safeParse(called?.input);
      if (called && (!input.success || balanceKey(input.data) !== balanceKey(balance.request))) mismatch = true;
      if (balanceContext && (balanceContext.account !== balance.account || balanceContext.chainId !== balance.chainId)) balanceConflict = true;
      balanceContext ??= { account: balance.account, chainId: balance.chainId };
      for (const asset of balance.assets) {
        const key = `${asset.kind}:${asset.assetId}`;
        const previous = seenAssets.get(key);
        if (previous && (BigInt(previous.amount) !== BigInt(asset.amount) || previous.decimals !== asset.decimals
          || previous.symbol.toLowerCase() !== asset.symbol.toLowerCase())) balanceConflict = true;
        else if (!previous) seenAssets.set(key, asset);
      }
      let idMentioned = true;
      if (balance.request.kind === 'one' && balance.request.asset.kind === 'id') {
        const id = balance.request.asset.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        idMentioned = new RegExp(`(?:^|[^\\p{L}\\p{M}\\p{N}_/:.-])${id}(?=$|[^\\p{L}\\p{M}\\p{N}_/:.-]|\\.+(?=$|\\s))`, 'u').test(userText);
      }
      if (balance.request.kind === 'one' &&
        (balance.request.asset.kind === 'symbol' && (contradictsSymbolMention(userText, balance.request.asset.value)
          || balance.assets.some(asset => contradictsSymbolMention(userText, asset.symbol)))
        || balance.request.asset.kind === 'id' && !idMentioned)) {
        selectionConflict = true;
        conflictedSelections.add(event.id);
      }
      if (!conflictedSelections.has(event.id)) balances.push(balance);
      if (balance.status !== 'complete') incompleteRead = true;
      else recoveredRead(event.name, called);
    } else if (ok && value !== undefined && value !== null && status !== WalletStatus.Error && (event.name !== ToolName.GetApprovals || status === WalletStatus.Ok)) {
      const previous = reads.get(event.name);
      if (previous) previous.push(value); else reads.set(event.name, [value]);
      recoveredRead(event.name, called);
    } else {
      const rejected = failedReads.get(event.id)?.rejected === true
        || object && 'kind' in decision && decision.kind === 'denied'
          && 'code' in decision && decision.code === 'INVALID_INPUT';
      failRead(event.id, event.name, called?.input, called?.retry, rejected);
    }
  };

  for await (const event of events) {
    switch (event.type) {
      case 'step-start': text = ''; yield event; break;
      case 'text': text += event.delta; break;
      case 'tool-call': call(event); yield event; break;
      case 'tool-result':
        result(event);
        yield event;
        if (event.name === 'get_realm_info' && policy.evidence?.selected()) {
          for await (const source of policy.evidence.answer()) {
            if (source.type === 'text') sourceAnswers.push(source.delta);
            else {
              if (source.type === 'tool-call') call(source);
              else if (source.type === 'tool-result') result(source);
              yield source;
            }
          }
        }
        break;
      case 'tool-error':
        toolAttempted = true;
        if (pending.has(event.id) && pending.get(event.id)?.name !== event.name) mismatch = true;
        if (!isRead(event.name)) outcomes.push(t('Transaction preparation was not confirmed.', '거래 준비를 확인하지 못했습니다.'));
        else failRead(event.id, event.name, pending.get(event.id)?.input, pending.get(event.id)?.retry, failedReads.get(event.id)?.rejected);
        pending.delete(event.id);
        yield event;
        break;
      case 'done': {
        const done = { ...event, verifiedAnswer: undefined };
        if (event.aborted && !outcomes.length) { yield { ...done, messages: [] }; break; }
        const readFailed = incompleteRead || failedReads.size > 0 || pending.size > 0;
        const lookup = intent.kind === 'lookup' ? intent : undefined;
        const requirements = lookup?.requests.filter(request => request.target === 'balance') ?? [];
        const hasOther = lookup?.requests.some(request => request.target === 'other') === true;
        const balanceComplete = requirements.every(requirement => balances.some(balance => balance.status === 'complete' && balanceKey(balance.request) === balanceKey(requirement.request)));
        const otherComplete = !hasOther || !!policy.requiredReads?.length && policy.requiredReads.every(name => reads.has(name));
        const evidenceComplete = !policy.evidence?.selected() || policy.evidence.verified();
        const lookupComplete = !!lookup?.requests.length && balanceComplete && otherComplete && evidenceComplete;
        const explanationRequested = lookup?.explanation !== undefined;
        const explanationComplete = !explanationRequested || !!text.trim()
          && (policy.explanationComplete?.() ?? (!event.aborted && event.finishReason === 'stop'));
        const modelOnly = (intent.kind === 'explanation' || intent.kind === 'clarification' || intent.kind === 'chat') && !toolAttempted && !readFailed && !!text.trim();
        const complete = lookupComplete && explanationComplete && !readFailed && !mismatch && !selectionConflict && !balanceConflict && !outcomes.length;
        const facts = balanceConflict ? [] : balances.map(formatBalance);
        for (const [name, values] of reads) {
          if (policy.evidence?.selected() && (name === 'get_realm_info' || name === 'get_realm_source')) continue;
          for (const value of values) facts.push(`${name}${TOOL_DATA_HEADER}\n${JSON.stringify(value, null, 2) ?? 'null'}`);
        }
        facts.push(...sourceAnswers);
        const sections = outcomes.length ? [...outcomes] : facts;
        if (lookup && policy.account) sections.unshift(`Account: ${policy.account}`);
        if ((modelOnly || explanationRequested) && text.trim()) sections.push(text);
        if (readFailed) sections.push(t('Some lookups could not be verified. Review the individual tool results.', '일부 조회를 확인하지 못했습니다. 각 도구 결과를 직접 확인해 주세요.'));
        if (lookup && !lookupComplete && !policy.evidence?.selected()
          && (!readFailed || hasOther && !otherComplete && !policy.requiredReads?.length)) {
          const other = lookup.requests.find(request => request.target === 'other');
          const question = other && lookup.requests.length === 1 && !lookup.explanation && userText.trim()
            ? userText.trim().slice(0, 2048) : other?.query;
          sections.push(question ? `${t('Unable to complete the requested lookup', '요청한 조회를 완료하지 못했습니다')}: ${question}`
            : t('The required wallet lookups did not complete successfully.', '필요한 지갑 조회가 정상적으로 완료되지 않았습니다.'));
        }
        if (explanationRequested && !explanationComplete) sections.push(t('The requested explanation did not complete.', '요청한 설명이 완료되지 않았습니다.'));
        if (intent.kind === 'prepare' && !prepared && !outcomes.length) sections.push(t('No transaction was prepared. The requested preparation did not complete.', '거래가 준비되지 않았습니다. 요청한 준비가 완료되지 않았습니다.'));
        if (mismatch) sections.push(t('Tool results did not match the requested action and are not trusted.', '도구 결과가 요청한 작업과 일치하지 않아 신뢰할 수 없습니다.'));
        if (selectionConflict) sections.push(t('The selected asset differs from the asset mentioned. Please confirm which asset you want.', '선택된 자산이 언급하신 자산과 다릅니다. 원하시는 자산을 확인해 주세요.'));
        if (balanceConflict) sections.push(t('Balance lookups returned conflicting results. Please try again.', '잔액 조회 결과가 서로 충돌합니다. 다시 시도해 주세요.'));
        yield { type: 'text', delta: sections.join('\n\n') || t('No wallet lookup or answer completed.', '완료된 지갑 조회나 답변이 없습니다.') };
        const warnings = [...event.warnings];
        if (modelOnly) {
          if (intent.kind !== 'chat') warnings.push('No wallet lookup was performed; this is an unverified model explanation.');
        } else if (explanationRequested && text.trim()) warnings.push('The explanatory text is model-generated; current facts are rendered separately from tool results.');
        if (auditFailed || policy.auditFailed?.()) warnings.push('Audit logging failed. Completed tool results were preserved and further execution was paused.');
        const completion = { ...done, warnings };
        // A confirmed host handoff cannot be undone by an audit write failure.
        // Remember it for later turns, but do not commit audit-failed refusals.
        const preparationAnswered = intent.kind === 'prepare' && outcomes.length > 0 && !mismatch
          && (prepared || (!auditFailed && !policy.auditFailed?.()));
        yield (complete || preparationAnswered) && !event.aborted ? { ...completion, verifiedAnswer: true }
          : modelOnly && !event.aborted ? completion : { ...completion, messages: [] };
        break;
      }
      default: yield event;
    }
  }
}

/** The answer as the conversation may keep it: untrusted tool data stays visible to the user, never in history. */
export const withoutToolData = (answer: string) => answer.replace(
  new RegExp(`^(\\S+)${TOOL_DATA_HEADER.replace(/[()]/g, '\\$&')}(?:\\n[^\\n]+)+`, 'gm'), '$1 result omitted from history.');
