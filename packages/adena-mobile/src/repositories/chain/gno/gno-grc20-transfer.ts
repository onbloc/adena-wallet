import { AppError, AppErrorCode } from '../../../core/errors';
import { Grc20RegistryConfig } from '../../../resources';
import { GnoMessage, GnoMessageType } from './gno-messages';
import { gnoLiteral } from './gno-qeval';
import { Grc20RouteFunc } from './gno-token-resource.repository';

export interface Grc20TransferInput {
  caller: string;
  registryKey: string;
  pkgPath: string;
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

// Same precedence as the extension: token route, chain helper realm, then a registry MsgRun.
export const buildGrc20TransferMessage = (input: Grc20TransferInput): GnoMessage => {
  const { caller, registryKey, pkgPath, toAddress, amount, route, config } = input;

  const routeArgs = route ? resolveRouteArgs(route, { to: toAddress, amount }) : null;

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

// MsgRun approve through grc20reg: the run realm acts as the signer, so the allowance is the signer's.
export const registryApprove = (caller: string, registry: Grc20RegistryConfig, tokenPath: string, spender: string, amount: string): GnoMessage => {
  const aliases = registry.registries.map((item, index) => ({ alias: `grc20reg${index}`, path: item.path }));
  const body = [
    'package main',
    '',
    'import (',
    ...aliases.map(({ alias, path }) => `\t${alias} ${gnoLiteral(path)}`),
    ')',
    '',
    'func main(cur realm) {',
    ...aliases.map(({ alias }) =>
      `\tif ${alias}.Get(${gnoLiteral(tokenPath)}) != nil { ${alias}.Approve(0, cur, ${gnoLiteral(tokenPath)}, address(${gnoLiteral(spender)}), ${amount}); return }`),
    `\tpanic("token is not registered: " + ${gnoLiteral(tokenPath)})`,
    '}',
    '',
  ].join('\n');

  return {
    type: GnoMessageType.VM_RUN,
    value: { caller, send: '', max_deposit: '', package: { name: 'main', path: '', files: [{ name: 'main.gno', body }] } },
  };
};

export interface Grc20ApproveInput {
  caller: string;
  registryKey: string;
  pkgPath: string;
  spender: string;
  // Raw integer amount in the token's smallest unit.
  amount: string;
  route?: Grc20RouteFunc;
  config: Grc20RegistryConfig;
}

// Same precedence as a swap's approval: the token's own route, then a registry MsgRun.
export const buildGrc20ApproveMessage = (input: Grc20ApproveInput): GnoMessage => {
  const { caller, registryKey, pkgPath, spender, amount, route, config } = input;

  // The amount is written into the MsgRun's source, so only digits may reach it.
  if (!/^\d+$/.test(amount)) {
    throw new AppError(AppErrorCode.INVALID_AMOUNT, 'Enter an amount greater than zero');
  }

  const routeArgs = route ? resolveRouteArgs(route, { spender, amount }) : null;

  if (route && routeArgs && pkgPath) {
    return {
      type: GnoMessageType.VM_CALL,
      value: { caller, send: '', max_deposit: '', pkg_path: pkgPath, func: route.name, args: routeArgs },
    };
  }

  return registryApprove(caller, config, registryKey, spender, amount);
};
