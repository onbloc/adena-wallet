import { AppError, AppErrorCode } from '../../../core/errors';
import { Grc20CallLayout, Grc20RegistryConfig } from '../../../resources';
import { GnoMessage, GnoMessageType } from './gno-messages';
import { gnoLiteral } from './gno-qeval';
import { parseRegistryKey } from './gno-token-key';
import { Grc20RouteFunc } from './gno-token-resource.repository';

export interface Grc20TransferInput {
  caller: string;
  // "{pkgPath}.{symbol}": the only source of the realm a direct call targets.
  registryKey: string;
  toAddress: string;
  amount: string;
  route?: Grc20RouteFunc;
  layout?: Grc20CallLayout;
  config: Grc20RegistryConfig;
}

// Direct-call args built from the token's trusted layout, never from the route: the curated route only opts in,
// and must call `func` with exactly that layout. Anything else takes the registry path.
export const directCallArgs = (
  layout: Grc20CallLayout | undefined,
  route: Grc20RouteFunc | undefined,
  func: 'Transfer' | 'Approve',
  registryKey: string,
  target: string,
  amount: string,
): string[] | null => {
  const symbol = parseRegistryKey(registryKey)?.symbol;

  if (!layout || !route || !symbol || symbol.startsWith('$') || !target || !amount) {
    return null;
  }

  const placeholder = func === 'Transfer' ? '$to' : '$spender';
  const template = layout === 'factory' ? [symbol, placeholder, '$amount'] : [placeholder, '$amount'];
  const agrees = route.name === func && route.args.length === template.length && route.args.every((arg, index) => arg === template[index]);

  if (!agrees) {
    return null;
  }

  return layout === 'factory' ? [symbol, target, amount] : [target, amount];
};

// Same precedence as the extension: token route, chain helper realm, then a registry MsgRun.
export const buildGrc20TransferMessage = (input: Grc20TransferInput): GnoMessage => {
  const { caller, registryKey, toAddress, amount, route, layout, config } = input;
  const pkgPath = parseRegistryKey(registryKey)?.pkgPath;

  if (!pkgPath) {
    throw new Error('invalid GRC20 token key');
  }

  const directArgs = directCallArgs(layout, route, 'Transfer', registryKey, toAddress, amount);

  if (directArgs) {
    return {
      type: GnoMessageType.VM_CALL,
      value: { caller, send: '', max_deposit: '', pkg_path: pkgPath, func: 'Transfer', args: directArgs },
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
const registryApprove = (caller: string, registry: Grc20RegistryConfig, tokenPath: string, spender: string, amount: string): GnoMessage => {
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
  // "{pkgPath}.{symbol}": the only source of the realm a direct call targets.
  registryKey: string;
  spender: string;
  // Raw integer amount in the token's smallest unit.
  amount: string;
  route?: Grc20RouteFunc;
  layout?: Grc20CallLayout;
  config: Grc20RegistryConfig;
}

// Same precedence as a swap's approval: a direct call with the token's trusted layout, then a registry MsgRun.
export const buildGrc20ApproveMessage = (input: Grc20ApproveInput): GnoMessage => {
  const { caller, registryKey, spender, amount, route, layout, config } = input;

  // The amount is written into the MsgRun's source, so only digits may reach it.
  if (!/^\d+$/.test(amount)) {
    throw new AppError(AppErrorCode.INVALID_AMOUNT, 'Enter an amount greater than zero');
  }

  const pkgPath = parseRegistryKey(registryKey)?.pkgPath;
  const directArgs = directCallArgs(layout, route, 'Approve', registryKey, spender, amount);

  if (directArgs && pkgPath) {
    return {
      type: GnoMessageType.VM_CALL,
      value: { caller, send: '', max_deposit: '', pkg_path: pkgPath, func: 'Approve', args: directArgs },
    };
  }

  return registryApprove(caller, config, registryKey, spender, amount);
};
