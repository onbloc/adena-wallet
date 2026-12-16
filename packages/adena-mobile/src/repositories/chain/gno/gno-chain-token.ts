import { Network } from '../../../domain/network';
import { Token, TokenType } from '../../../domain/token';
import { getNativeTokenFor } from '../../../resources';
import { cleanTokenName, cleanTokenSymbol } from './gno-token-label';

// A listed GRC20 as the chain describes it, or null when they disagree: registry decimals must match the listed
// ones, and the registry symbol and name, cleaned like API labels, replace the listed labels. The wrapped native
// coin moves 1:1 with the native coin in raw units, so it needs the native decimals instead of its registry ones
// (0 on gnoland-1); its labels are checked like any other GRC20.
export const verifyChainToken = async <T extends Token>(
  token: T,
  network: Network,
  wrappedNativePath: string | undefined,
  findChainToken: () => Promise<Token | null>,
): Promise<T | null> => {
  const onChain = await findChainToken();
  const symbol = cleanTokenSymbol(onChain?.symbol);
  const name = cleanTokenName(onChain?.name);

  if (!onChain || onChain.type !== TokenType.GRC20 || !symbol || !name) {
    return null;
  }

  const wrappedDecimals = token.id === wrappedNativePath ? getNativeTokenFor(network).decimals : undefined;
  const decimals = onChain.decimals === 0 ? wrappedDecimals ?? 0 : onChain.decimals;

  if (token.decimals !== decimals || (wrappedDecimals !== undefined && decimals !== wrappedDecimals)) {
    return null;
  }

  return { ...token, symbol, name };
};
