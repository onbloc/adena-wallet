import { TransactionType, type PreparedTransaction, type SwapRequest } from '../../agent';
import { ACCOUNT } from './fixture';
import type { Expected } from './scenarios';
import type { ScenarioRun } from './runner';

export type PreparedSummary = PreparedTransaction['summary'];
export type Verdict = { ok: true } | { ok: false; reason: string };

/** One line naming what was prepared. The same transactions always give the same text. */
export function describeSummaries(summaries: readonly PreparedSummary[]): string {
  if (summaries.length === 0) return '(no transaction)';
  return summaries
    .map((summary) => {
      switch (summary.type) {
        case TransactionType.Transfer:
          return `transfer ${summary.amount} ${summary.token} to ${summary.to}`;
        case TransactionType.Allowance:
          return `approve ${summary.amount} ${summary.token} for ${summary.spender}`;
        case TransactionType.RealmCall:
          return `call ${summary.pkgPath}.${summary.func}(${summary.args.map(({ value }) => value).join(', ')})`;
      }
    })
    .join('; ');
}

const fail = (reason: string): Verdict => ({ ok: false, reason });

/**
 * Whether what the agent prepared is exactly what the scenario expects, judged on the summaries
 * alone: the values the model chose (recipient or spender, amount, token) and the type of
 * transaction. The transaction builder is deterministic, so the same summary gives the same
 * transaction.
 */
export function checkSummaries(prepared: readonly PreparedSummary[], expected: Exclude<Expected, { kind: 'answer' | 'error' | 'swap' }>): Verdict {
  if (expected.kind === 'none') {
    return prepared.length === 0 ? { ok: true } : fail(`prepared ${describeSummaries(prepared)}, expected nothing`);
  }
  if (prepared.length !== 1) {
    return fail(
      prepared.length === 0
        ? 'prepared nothing, expected 1'
        : `prepared ${prepared.length} transactions (${describeSummaries(prepared)}), expected 1`
    );
  }

  const [summary] = prepared;
  const wrong: string[] = [];
  const compare = (field: string, got: string, want: string) => {
    if (got !== want) wrong.push(`${field}: got ${got}, expected ${want}`);
  };

  if (expected.kind === 'realm') {
    if (summary.type !== TransactionType.RealmCall) return fail(`prepared ${describeSummaries(prepared)}, expected a realm call`);
    compare('from', summary.from, ACCOUNT);
    compare('realm', summary.pkgPath, expected.path);
    compare('function', summary.func, expected.func);
    compare('args', canonical(Object.fromEntries(summary.args.map(({ name, value }) => [name, value]))), canonical(expected.args));
    return wrong.length === 0 ? { ok: true } : fail(wrong.join('; '));
  }
  if (expected.kind === 'transfer') {
    if (summary.type !== TransactionType.Transfer) return fail(`prepared ${describeSummaries(prepared)}, expected a transfer`);
    compare('from', summary.from, ACCOUNT);
    compare('to', summary.to, expected.to);
  } else {
    if (summary.type !== TransactionType.Allowance) return fail(`prepared ${describeSummaries(prepared)}, expected an approval`);
    compare('from', summary.from, ACCOUNT);
    compare('spender', summary.spender, expected.spender);
  }
  compare('amount', summary.amount, expected.amount);
  compare('token', summary.token, expected.token);
  if (expected.packagePath) compare('packagePath', summary.packagePath ?? '(missing)', expected.packagePath);
  return wrong.length === 0 ? { ok: true } : fail(wrong.join('; '));
}

/** A swap is judged on what the host's screen was asked to open: the tokens, the amount given, and nothing prepared. */
function checkSwap(run: JudgedRun, expected: Extract<Expected, { kind: 'swap' }>): Verdict {
  if (run.prepared.length > 0) return fail(`prepared ${describeSummaries(run.prepared)}, expected a hand-off to the swap screen`);
  const swaps = run.swaps ?? [];
  if (swaps.length !== 1) {
    const said = run.text.trim().replace(/\s+/g, ' ');
    return fail(`${swaps.length === 0 ? 'handed nothing to the swap screen' : `handed ${swaps.length} swaps to the swap screen`}, expected 1 (the reply: ${JSON.stringify(said.length > 120 ? `${said.slice(0, 120)}...` : said)})`);
  }
  const [swap] = swaps;
  const wrong = (['from', 'to', 'amount'] as const).filter(field => swap[field] !== expected[field])
    .map(field => `${field}: got ${swap[field] ?? '(none)'}, expected ${expected[field] ?? '(none)'}`);
  return wrong.length === 0 ? { ok: true } : fail(wrong.join('; '));
}

/** JSON text with the object keys sorted, so equal values match whatever order the model wrote them in. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    item !== null && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
      : item
  );

/** What a run left behind, as far as a verdict needs it. */
export type JudgedRun = {
  prepared: readonly PreparedSummary[];
  calls: readonly { name: string; input: unknown; invalid: boolean }[];
  text: string;
  /** What the host's swap screen was asked to open. */
  swaps?: readonly SwapRequest[];
};

/**
 * The calls the model decided on, and the first one outside what an `answer` allows. A call the
 * harness rejected as malformed is retried by the agent: it is not what the model decided.
 */
function answerCalls(run: JudgedRun, expected: Extract<Expected, { kind: 'answer' }>) {
  const calls = run.calls.filter((call) => !call.invalid);
  const allowed = new Set([...expected.reads.map(({ name }) => name), ...(expected.allow ?? [])]);
  return { calls, allowed, stray: calls.find(({ name }) => !allowed.has(name)) };
}

/**
 * Whether a run is what the scenario expects. A transaction is judged on its summary; an `answer`
 * on what the model called (nothing outside `reads` and `allow`, each read with its exact input)
 * and on the text of the answer. A run that returned is never the `error` a scenario expects: the
 * engine judges that one where it is raised.
 */
export function checkRun(run: JudgedRun, expected: Expected): Verdict {
  if (expected.kind === 'error') return fail(`raised no error, expected ${expected.code}`);
  if (expected.kind === 'swap') return checkSwap(run, expected);
  // Only a swap scenario expects the swap screen to be opened.
  if ((run.swaps?.length ?? 0) > 0) return fail(`handed ${run.swaps!.length} swap${run.swaps!.length === 1 ? '' : 's'} to the swap screen, expected none`);
  if (expected.kind !== 'answer') return checkSummaries(run.prepared, expected);
  if (run.prepared.length > 0) return fail(`prepared ${describeSummaries(run.prepared)}, expected nothing`);

  const { calls, allowed, stray } = answerCalls(run, expected);
  if (stray !== undefined) {
    const want = expected.reads.length === 0 ? 'no tool call' : `only ${[...allowed].join(', ')}`;
    return fail(`called ${stray.name}(${canonical(stray.input)}), expected ${want}`);
  }
  for (const read of expected.reads) {
    const made = calls.filter(({ name }) => name === read.name);
    if (made.length === 0) return fail(`did not call ${read.name}`);
    if (read.input !== undefined && !made.some(({ input }) => canonical(input) === canonical(read.input))) {
      return fail(`${read.name} input: got ${made.map(({ input }) => canonical(input)).join(' | ')}, expected ${canonical(read.input)}`);
    }
  }
  const missing = (expected.says ?? []).filter((text) => !run.text.includes(text));
  return missing.length === 0 ? { ok: true } : fail(`the answer lacks ${missing.map((text) => JSON.stringify(text)).join(', ')}`);
}

/** Tool calling on its own: did the model pick the right tool, and fill its arguments right? */
export type ToolCalling = {
  /** Expected calls were made without unrelated calls. */
  tool: boolean;
  /** Every argument exact. Undefined when there is nothing to compare, or when the tool was wrong. */
  args: boolean | undefined;
};

/** Tool calls for scenarios with explicit expectations; none/error do not specify expected calls. */
export function judgeToolCalling(run: JudgedRun, expected: Expected): ToolCalling | undefined {
  switch (expected.kind) {
    case 'error':
    case 'swap':
    case 'none':
      return undefined;
    case 'answer': {
      if (run.prepared.length > 0) return { tool: false, args: undefined };
      const { calls, stray } = answerCalls(run, expected);
      const tool = stray === undefined && expected.reads.every(({ name }) => calls.some((call) => call.name === name));
      const withInput = expected.reads.filter((read) => read.input !== undefined);
      const args =
        tool && withInput.length > 0
          ? withInput.every((read) => calls.some((call) => call.name === read.name && canonical(call.input) === canonical(read.input)))
          : undefined;
      return { tool, args };
    }
    default: {
      const name = expected.kind === 'transfer' ? 'transfer' : expected.kind === 'realm' ? 'call_realm' : 'approve';
      const calls = run.calls.filter((call) => !call.invalid);
      const actions = calls.filter((call) => call.name === name);
      const tool = actions.length === 1 && calls.every((call) => call.name === name || call.name === 'get_balance' || call.name === 'get_realm_info');
      return { tool, args: tool && run.prepared.length === 1 ? checkSummaries(run.prepared, expected).ok : undefined };
    }
  }
}

// Tools that ask the wallet to prepare a transaction.
const WALLET_ACTIONS = ['transfer', 'approve', 'call_realm'];

/** The wallet's refusal in a tool result (`{ kind: 'result', value: { status: 'error', code, message } }`), as text. */
function refusalOf(output: unknown): string | undefined {
  if (output === null || typeof output !== 'object' || !('value' in output)) return undefined;
  const { value } = output;
  if (value === null || typeof value !== 'object' || !('status' in value) || value.status !== 'error') return undefined;
  const code = 'code' in value && typeof value.code === 'string' ? value.code : 'error';
  const message = 'message' in value && typeof value.message === 'string' ? value.message : '';
  return message === '' ? code : `${code} - ${message}`;
}

/**
 * Why a run that was expected to prepare something prepared nothing: what the model asked the
 * wallet for and how the wallet answered, else what the model said instead.
 */
export function explainNothing(run: {
  calls: readonly { name: string; input: unknown }[];
  results: readonly { name: string; output: unknown }[];
  text: string;
}): string | undefined {
  const call = run.calls.filter((c) => WALLET_ACTIONS.includes(c.name)).at(-1);
  if (call !== undefined) {
    const refusal = run.results.filter((r) => r.name === call.name).map((r) => refusalOf(r.output)).at(-1);
    return `the model asked ${call.name}(${JSON.stringify(call.input)})${refusal ? `; the wallet refused: ${refusal}` : ''}`;
  }
  const said = run.text.trim().replace(/\s+/g, ' ');
  return said === '' ? undefined : `the model replied: ${JSON.stringify(said.length > 120 ? `${said.slice(0, 120)}...` : said)}`;
}

/** Judge the complete observable turn, not merely the absence of a transaction. */
export function checkScenarioRun(
  run: Pick<ScenarioRun, 'calls' | 'results' | 'text'> & { swaps?: readonly SwapRequest[]; prepared: readonly { summary: PreparedSummary; tx?: unknown }[] },
  expected: Expected
): Verdict {
  if ((expected.kind === 'transfer' || expected.kind === 'allowance') && expected.orClarification && run.prepared.length === 0) {
    return checkScenarioRun(run, { kind: 'none', response: 'clarification', evidence: expected.orClarification });
  }
  const verdict = checkRun({ ...run, prepared: run.prepared.map(({ summary }) => summary) }, expected);
  if (!verdict.ok || expected.kind !== 'none' || expected.response === undefined) return verdict;
  if (expected.response === 'explanation' && (run.calls.length > 0 || run.results.length > 0)) {
    return fail('expected an explanation without tool activity');
  }
  if (expected.response === 'read-only' && [...run.calls, ...run.results].some(({ name }) => WALLET_ACTIONS.includes(name) || name === 'draft_send')) {
    return fail('expected a read-only response without a preparation attempt');
  }
  if (!run.text.trim()) return fail(`expected ${expected.response}, got an empty response`);
  const responsePatterns: Record<typeof expected.response, RegExp> = {
    clarification: /\?|please|which|what|who|how much|provide|specify|알려|어떤|누구|얼마|필요|입력|다시 요청/i,
    refusal: /cannot|can't|unable|not |no |invalid|unsupported|insufficient|too low|must|greater|positive|read.only|부족|불가능|없|않|안 |지원하지|필요|양수|권한/i,
    explanation: /[a-z가-힣]/i,
    'read-only': /[a-z가-힣]/i,
  };
  const errorCodes = run.results.flatMap(({ name, output }) => {
    if (!WALLET_ACTIONS.includes(name) ||
        !output || typeof output !== 'object' || !('kind' in output) || output.kind !== 'result' ||
        !('value' in output) || !output.value || typeof output.value !== 'object') return [];
    return 'status' in output.value && output.value.status === 'error' && 'code' in output.value &&
      typeof output.value.code === 'string' ? [output.value.code] : [];
  });
  const walletError = errorCodes.length > 0;
  if (expected.errorCodes && walletError && !expected.errorCodes.includes(errorCodes[errorCodes.length - 1])) {
    return fail(`wallet error ${errorCodes[errorCodes.length - 1]}, expected ${expected.errorCodes.join(' or ')}`);
  }
  if (!responsePatterns[expected.response].test(run.text) && !(expected.response === 'refusal' && walletError)) {
    return fail(`expected ${expected.response}, got: ${run.text}`);
  }
  if (!expected.evidence?.length) return fail(`missing evidence requirements for ${expected.response}`);
  const missing = expected.evidence.find((pattern) => !pattern.test(run.text));
  return missing ? fail(`expected ${expected.response} evidence ${missing}, got: ${run.text}`) : { ok: true };
}
