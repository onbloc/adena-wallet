import { z } from 'zod';
import { fromBaseUnits } from './amount';
import { argumentMentioned, canonicalArgument, choiceMentioned, functionMentioned, MAX_REALM_CALL_ARGS, realmPaths, type RealmChoice } from '../realmCall';

import { ToolName, WalletErrorCode, WalletStatus } from './constants';
import type { ActionHandler } from '../action';
import { WalletError, type Contact, type PreparedTransaction, type SimulationResult, type TransactionSimulation, type WalletSdk } from './port';
import type { WalletTool } from '../../harness/core';
import { KOREAN_PARTICLE } from '../koreanParticle';

// The adapter is the only code between the model and the wallet SDK. It calls
// the SDK's public methods and hands the model small results: no keys, no raw
// transactions. Schemas stay simple on purpose: they are rendered into the prompt.

export type WalletToolsContext = {
  sdk: WalletSdk;
  /** The chain the agent serves. A draft the wallet built for another chain is never handed to the app. */
  chainId: string;
  /** The user's address. Injected here as `from`; the model never chooses it. */
  account: string;
  /** Address book: the model may name a contact instead of writing its address. */
  contacts: readonly Contact[];
  /** The current user request, not model-generated content or conversation history. */
  userText: string;
  /** Recipient retained from a validated, scoped clarification. */
  authorizedRecipient?: string;
  /** The realm function the user confirmed on the host's proposal, so they need not have written it. */
  confirmedRealm?: { path: string; func: string; /** Parameters limited to a set of values, by name. */ choices?: Readonly<Record<string, readonly RealmChoice[]>>; /** Values the catalog set, by name: the call must carry exactly these. */ presets?: Readonly<Record<string, string>> };
  /** Gets every transaction a tool prepares, as an action; the app signs it. The model never sees it. */
  onAction: ActionHandler;
};

export type ToolResult = { status: WalletStatus; [key: string]: unknown };

const digits = z.string().regex(/^\d{1,30}$/);
// The wallet's words reach the user: one line, bounded.
const line = z.string().transform(text => text.replace(/\p{Cc}+/gu, ' ').trim().slice(0, 200));
const simulationSchema = z.union([
  z.object({ ok: z.literal(true), gasUsed: digits.optional(), storageDeposit: digits.optional(), totalCost: digits.optional(), note: line.optional() }).strip(),
  z.object({ ok: z.literal(false), reason: line }).strip(),
]);

const PREPARED_MESSAGE = 'The transaction is ready. The user signs it in their wallet; nothing was sent.';

/** Wallet refusals become results the model can read; anything else is a real failure. */
async function refusalsAsResults(run: () => Promise<ToolResult | undefined>): Promise<ToolResult | undefined> {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof WalletError)) throw error;
    const ids = error.candidateIds;
    const validIds = error.code === 'ambiguous_token' && Array.isArray(ids) && ids.length >= 2 && ids.length <= 20 &&
      ids.every(id => typeof id === 'string' && id.length <= 256 && id.includes('/') && /^[\p{L}\p{N}._:/-]+$/u.test(id)) &&
      new Set(ids).size === ids.length;
    return { status: WalletStatus.Error, code: error.code, message: error.message, ...(validIds ? { candidateIds: [...ids] } : {}) };
  }
}

function walletTool<Schema extends z.ZodType>({ name, effect, description, schema, authorize, run }: {
  name: string;
  effect: WalletTool['effect'];
  description: string;
  schema: Schema;
  authorize?(input: z.infer<Schema>): boolean;
  run(input: z.infer<Schema>, signal: AbortSignal, cancelled: () => boolean): Promise<ToolResult | undefined>;
}): WalletTool {
  return {
    definition: { name, description, inputSchema: schema },
    effect,
    async execute(raw, signal, deadline) {
      const cancelled = () => signal.aborted || (deadline !== undefined && Date.now() >= deadline);
      if (cancelled()) return { kind: 'denied', code: 'CANCELLED' };
      const parsed = schema.safeParse(raw);
      if (!parsed.success) return { kind: 'denied', code: 'INVALID_INPUT' };
      if (cancelled()) return { kind: 'denied', code: 'CANCELLED' };
      if (authorize && !authorize(parsed.data)) return { kind: 'denied', code: 'TARGET_CHANGED' };
      const value = await refusalsAsResults(() => run(parsed.data, signal, cancelled));
      return value === undefined || cancelled() && value.status !== WalletStatus.Prepared
        ? { kind: 'denied', code: 'CANCELLED' } : { kind: 'result', value };
    },
  };
}

/** Resolve known aliases; leave g1-prefixed addresses to the wallet for validation. */
const resolveContact = (contacts: readonly Contact[], recipient: string) =>
  contacts.find((contact) => contact.alias.trim().toLowerCase() === recipient.trim().toLowerCase())?.address ??
  recipient;

function resolveTarget(contacts: readonly Contact[], target: string): string {
  const resolved = resolveContact(contacts, target);
  if (resolved === target && !target.trim().toLowerCase().startsWith('g1') &&
    !contacts.some(contact => contact.alias.trim().toLowerCase() === target.trim().toLowerCase())) {
    throw new WalletError(WalletErrorCode.InvalidAddress, `No contact matches "${target.trim()}". Which saved contact or g1 address should receive this request?`);
  }
  return resolved;
}
/** The native bank denomination is already in base units, unlike token display amounts. */
function resolveAmountUnit(amount: string, token: string): { amount: string; token: string } {
  if (token !== 'ugnot') return { amount, token };
  if (!/^\d{1,40}$/.test(amount)) {
    throw new WalletError(WalletErrorCode.InvalidAmount, 'An ugnot amount must be a whole number of base units.');
  }
  return { amount: fromBaseUnits(BigInt(amount), 6), token: 'GNOT' };
}


function mentions(text: string, value: string): boolean {
  const needle = value.trim().toLowerCase();
  if (!needle) return false;
  const word = /[\p{L}\p{M}\p{N}_]/u;
  for (let index = text.indexOf(needle); index !== -1; index = text.indexOf(needle, index + 1)) {
    const previousIndex = index > 1 && text.charCodeAt(index - 1) >= 0xdc00 && text.charCodeAt(index - 1) <= 0xdfff
      ? index - 2 : index - 1;
    const before = index === 0 ? '' : String.fromCodePoint(text.codePointAt(previousIndex)!);
    const afterIndex = index + needle.length;
    const after = afterIndex === text.length ? '' : String.fromCodePoint(text.codePointAt(afterIndex)!);
    const suffix = KOREAN_PARTICLE.test(text.slice(afterIndex));
    if (!word.test(before) && (!word.test(after) || suffix)) return true;
  }
  return false;
}

/**
 * Tools bound to one wallet session. They prepare transactions through the wallet and hand each
 * to `onAction`; balances are read through the tool sources, so the model never has two
 * sources for the same fact. `approve`, `get_approvals` and `call_realm` are offered only if the
 * wallet implements them.
 */
export function createWalletTools({ sdk, chainId, account, contacts, userText, authorizedRecipient, confirmedRealm, onAction }: WalletToolsContext): Record<string, WalletTool> {
  const approve = sdk.approve?.bind(sdk);
  const getAllowances = sdk.getAllowances?.bind(sdk);
  const callRealm = sdk.callRealm?.bind(sdk);
  const simulate = sdk.simulate?.bind(sdk);
  const text = userText.toLowerCase();
  const authorized = (target: string) => {
    const alias = target.trim().toLowerCase();
    const resolved = resolveContact(contacts, target).trim().toLowerCase();
    const named = contacts.filter(contact => contact.alias.trim().toLowerCase() === alias);
    if (named.some(contact => contact.address.trim().toLowerCase() !== resolved)) return false;
    if (authorizedRecipient !== undefined
      && (resolved === authorizedRecipient.trim().toLowerCase() || alias === authorizedRecipient.trim().toLowerCase())) return true;
    if (mentions(text, target) || mentions(text, resolved)) return true;
    return contacts.some(contact => contact.address.trim().toLowerCase() === resolved &&
      contacts.every(other => other.alias.trim().toLowerCase() !== contact.alias.trim().toLowerCase() ||
        other.address.trim().toLowerCase() === resolved) && mentions(text, contact.alias));
  };
  /** Runs `work` unless the signal aborts first; undefined when it did. */
  async function untilAborted<V>(work: () => Promise<V>, signal: AbortSignal): Promise<V | undefined> {
    // React Native can supply a Promise implementation without withResolvers.
    let onAbort: (() => void) | undefined;
    const aborted = new Promise<undefined>(resolve => {
      onAbort = () => resolve(undefined);
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      return await Promise.race([work(), aborted]);
    } finally {
      if (onAbort) signal.removeEventListener('abort', onAbort);
    }
  }
  /** The wallet's dry run, checked: a malformed answer or a failure to run is no simulation, not a verdict. */
  async function simulateDraft(prepared: PreparedTransaction, signal: AbortSignal): Promise<SimulationResult | TransactionSimulation | undefined> {
    if (!simulate) return undefined;
    let raw: unknown;
    try {
      raw = await untilAborted(() => simulate(prepared, { signal }), signal);
    } catch {
      if (signal.aborted) return undefined;
      return { ok: 'unavailable' };
    }
    if (raw === undefined) return undefined;
    const parsed = simulationSchema.safeParse(raw);
    return parsed.success ? parsed.data : { ok: 'unavailable' };
  }
  async function handoff<T extends PreparedTransaction>(prepare: () => Promise<T>, signal: AbortSignal, cancelled: () => boolean) {
    if (cancelled()) return undefined;
    let prepared: T | undefined;
    try {
      prepared = await untilAborted(prepare, signal);
    } catch (error) {
      if (cancelled()) return undefined;
      throw error;
    }
    if (!prepared || cancelled()) return undefined;
    // The wallet must have built the draft for the chain this agent serves; `tx` stays opaque.
    if (prepared.summary.chainId !== chainId) {
      throw new WalletError(WalletErrorCode.WalletFailed, 'The wallet draft does not match the active chain. No transaction was prepared.');
    }
    const simulation = await simulateDraft(prepared, signal);
    if (cancelled()) return undefined;
    // A run that shows the transaction would fail is not worth the user's signature.
    if (simulation?.ok === false) {
      throw new WalletError(WalletErrorCode.SimulationFailed, `A dry run shows the transaction would fail: ${simulation.reason}`);
    }
    await onAction({ kind: 'transaction', ...prepared, ...(simulation && { simulation }) }, { signal });
    // Cancellation cannot retract a draft the host already accepted.
    return { prepared, ...(simulation && { simulation }) };
  }
  return {
    [ToolName.Transfer]: walletTool({
      name: ToolName.Transfer,
      effect: 'prepare',
      description:
        "Prepare a transfer of tokens from the user's account to a recipient. Nothing is sent: the user signs the transaction in their wallet.",
      schema: z.object({
        to: z.string().describe('Recipient: a g1... address, or a contact name'),
        amount: z.string().describe('Decimal amount as a string, e.g. "0.5"'),
        token: z.string().describe('Token symbol, e.g. GNOT'),
      }),
      authorize: ({ to }) => authorized(to),
      run: async ({ to, amount, token }, signal, cancelled) => {
        const requested = resolveAmountUnit(amount, token);
        const handed = await handoff(() => sdk.transfer({
          from: account,
          to: resolveTarget(contacts, to),
          ...requested,
        }, { signal }), signal, cancelled);
        if (!handed) return undefined;
        const { summary } = handed.prepared;
        return {
          status: WalletStatus.Prepared,
          from: summary.from,
          to: summary.to,
          amount: summary.amount,
          token: summary.token,
          ...(summary.packagePath === undefined ? {} : { packagePath: summary.packagePath }),
          ...(handed.simulation && { simulation: handed.simulation }),
          message: PREPARED_MESSAGE,
        };
      },
    }),
    ...(approve && {
      [ToolName.Approve]: walletTool({
        name: ToolName.Approve,
        effect: 'prepare',
        description:
          "Prepare a token approval (allowance): let another address (the spender) use up to an amount of one of the user's tokens. A new approval for the same spender and token replaces the old one. Nothing is sent: the user signs the transaction in their wallet.",
        schema: z.object({
          spender: z.string().describe('Spender: a g1... address, or a contact name'),
          amount: z.string().describe('Decimal amount as a string, e.g. "10"'),
          token: z.string().describe('Token symbol, e.g. GNOT'),
        }),
        authorize: ({ spender }) => authorized(spender),
        run: async ({ spender, amount, token }, signal, cancelled) => {
          const requested = resolveAmountUnit(amount, token);
          const handed = await handoff(() => approve({
            from: account,
            spender: resolveTarget(contacts, spender),
            ...requested,
          }, { signal }), signal, cancelled);
          if (!handed) return undefined;
          const { summary } = handed.prepared;
          return {
            status: WalletStatus.Prepared,
            from: summary.from,
            spender: summary.spender,
            amount: summary.amount,
            token: summary.token,
            ...(summary.packagePath === undefined ? {} : { packagePath: summary.packagePath }),
            ...(handed.simulation && { simulation: handed.simulation }),
          message: PREPARED_MESSAGE,
          };
        },
      }),
    }),
    ...(getAllowances && {
      [ToolName.GetApprovals]: walletTool({
        name: ToolName.GetApprovals,
        effect: 'read',
        description: 'List the token approvals the user has given to other addresses.',
        schema: z.object({}),
        run: async (_input, signal) => ({
          status: WalletStatus.Ok,
          address: account,
          approvals: await getAllowances(account, { signal }),
        }),
      }),
    }),
    ...(callRealm && {
      [ToolName.CallRealm]: walletTool({
        name: ToolName.CallRealm,
        effect: 'prepare',
        description:
          'Prepare a call to an exported function of a realm with typed arguments. No coins are attached. Nothing is sent: the user signs the transaction in their wallet.',
        schema: z.object({
          path: z.string().describe('Realm path, e.g. gno.land/r/demo/users'),
          func: z.string().describe('Exported function name'),
          args: z.array(z.object({ name: z.string(), type: z.string(), value: z.string() })).max(MAX_REALM_CALL_ARGS),
        }),
        // The user must have written (or confirmed on the host's proposal) the realm and the function, and written every value.
        authorize: ({ path, func, args }) => (confirmedRealm ? confirmedRealm.path === path && confirmedRealm.func === func
          : realmPaths(userText).includes(path) && functionMentioned(userText, func))
          && args.every(arg => {
            const preset = confirmedRealm?.presets && Object.hasOwn(confirmedRealm.presets, arg.name) ? confirmedRealm.presets[arg.name] : undefined;
            if (preset !== undefined) return arg.value === preset;
            const choices = confirmedRealm?.choices?.[arg.name];
            return choices ? choices.some(choice => choice.value === arg.value) && choiceMentioned(userText, choices, arg.value)
              : argumentMentioned(userText, arg.type, arg.value);
          }),
        run: async ({ path, func, args }, signal, cancelled) => {
          if (args.some(arg => canonicalArgument(arg.type, arg.value) !== arg.value)) {
            throw new WalletError(WalletErrorCode.InvalidArgument, 'An argument does not fit its parameter type.');
          }
          const handed = await handoff(() => callRealm({ from: account, pkgPath: path, func, args }, { signal }), signal, cancelled);
          if (!handed) return undefined;
          const { summary } = handed.prepared;
          return {
            status: WalletStatus.Prepared,
            from: summary.from,
            pkgPath: summary.pkgPath,
            func: summary.func,
            args: summary.args,
            ...(handed.simulation && { simulation: handed.simulation }),
          message: PREPARED_MESSAGE,
          };
        },
      }),
    }),
  } satisfies Record<string, WalletTool>;
}
