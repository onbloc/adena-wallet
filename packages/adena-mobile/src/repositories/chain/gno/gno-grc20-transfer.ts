import { Grc20RegistryConfig } from '../../../resources';
import { GnoMessage, GnoMessageType } from './gno-messages';
import { gnoLiteral } from './gno-qeval';
import { parseRegistryKey } from './gno-token-key';
import { Grc20RouteFunc } from './gno-token-resource.repository';

export interface Grc20TransferInput {
  caller: string;
  // "{pkgPath}.{symbol}": the only source of the realm a route calls.
  registryKey: string;
  toAddress: string;
  amount: string;
  route?: Grc20RouteFunc;
  config: Grc20RegistryConfig;
}

const PLACEHOLDERS = new Set(['to', 'from', 'spender', 'owner', 'amount']);

// Resolves "$to"/"$amount" placeholders; unknown or empty placeholders abort the route.
export const resolveRouteArgs = (route: Grc20RouteFunc, values: Record<string, string | undefined>): string[] | null => {
  const resolved: string[] = [];

  for (const arg of route.args) {
    if (arg.startsWith('$$')) {
      resolved.push(arg.slice(1));
      continue;
    }

    if (!arg.startsWith('$')) {
      resolved.push(arg);
      continue;
    }

    const key = arg.slice(1);
    const value = PLACEHOLDERS.has(key) ? values[key] : undefined;

    if (!value) {
      return null;
    }

    resolved.push(value);
  }

  return resolved;
};

type RouteValues = Partial<Record<'to' | 'from' | 'spender' | 'owner' | 'amount', string>>;

// A curated route is used only when it calls `func`, binds every given value exactly once with no other
// placeholder, and its only literal is the registry key's symbol (a token selector such as grc20factory's).
// Anything else, e.g. an opaque selector that could name another token of the realm, takes the registry path.
export const resolveTokenRouteArgs = (route: Grc20RouteFunc, func: string, registryKey: string, values: RouteValues): string[] | null => {
  const symbol = parseRegistryKey(registryKey)?.symbol;
  const placeholders = route.args.filter(arg => arg.startsWith('$') && !arg.startsWith('$$')).map(arg => arg.slice(1));
  const literals = route.args.filter(arg => !arg.startsWith('$') || arg.startsWith('$$')).map(arg => (arg.startsWith('$$') ? arg.slice(1) : arg));
  const keys = Object.keys(values) as (keyof RouteValues)[];
  const bound = route.name === func
    && placeholders.length === keys.length
    && keys.every(key => Boolean(values[key]) && placeholders.filter(placeholder => placeholder === key).length === 1)
    && literals.every(literal => literal === symbol);

  return bound ? resolveRouteArgs(route, values) : null;
};

// Same precedence as the extension: token route, chain helper realm, then a registry MsgRun.
export const buildGrc20TransferMessage = (input: Grc20TransferInput): GnoMessage => {
  const { caller, registryKey, toAddress, amount, route, config } = input;
  const pkgPath = parseRegistryKey(registryKey)?.pkgPath;

  if (!pkgPath) {
    throw new Error('invalid GRC20 token key');
  }

  const routeArgs = route ? resolveTokenRouteArgs(route, 'Transfer', registryKey, { to: toAddress, amount }) : null;

  if (route && routeArgs) {
    return {
      type: GnoMessageType.VM_CALL,
      value: { caller, send: '', max_deposit: '', pkg_path: pkgPath, func: route.name, args: routeArgs },
    };
  }

  if (config.helperPath) {
    return {
      type: GnoMessageType.VM_CALL,
      value: { caller, send: '', max_deposit: '', pkg_path: config.helperPath, func: 'Transfer', args: [registryKey, toAddress, amount] },
    };
  }

  const aliases = config.registries.map((registry, index) => ({ alias: `grc20reg${index}`, path: registry.path }));
  const body = [
    'package main',
    '',
    'import (',
    ...aliases.map(({ alias, path }) => `\t${alias} ${gnoLiteral(path)}`),
    ')',
    '',
    'func main(cur realm) {',
    ...aliases.map(({ alias }) =>
      `\tif ${alias}.Get(${gnoLiteral(registryKey)}) != nil { ${alias}.Transfer(0, cur, ${gnoLiteral(registryKey)}, address(${gnoLiteral(toAddress)}), ${amount}); return }`),
    `\tpanic("token is not registered: " + ${gnoLiteral(registryKey)})`,
    '}',
    '',
  ].join('\n');

  return {
    type: GnoMessageType.VM_RUN,
    value: { caller, send: '', max_deposit: '', package: { name: 'main', path: '', files: [{ name: 'main.gno', body }] } },
  };
};
