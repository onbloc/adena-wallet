import { Network } from '../../../domain/network';
import { Token, TokenType } from '../../../domain/token';
import { getNativeTokenFor } from '../../../resources';
import { cleanTokenName, cleanTokenSymbol } from './gno-token-label';

// A listed GRC20 as the chain describes it, or null when they disagree: registry decimals must match the listed
// ones, and the registry symbol and name, cleaned like API labels, replace the listed labels. The wrapped native
// coin moves 1:1 with the native coin in raw units and its registry decimals (0 on gnoland-1) never apply, so it
// needs the native decimals.
export const verifyChainToken = async <T extends Token>(
  token: T,
  network: Network,
  wrappedNativePath: string | undefined,
  findChainToken: () => Promise<Token | null>,
): Promise<T | null> => {
  if (token.id === wrappedNativePath) {
    return token.decimals === getNativeTokenFor(network).decimals ? token : null;
  }

  const onChain = await findChainToken();
  const symbol = cleanTokenSymbol(onChain?.symbol);
  const name = cleanTokenName(onChain?.name);

  if (!onChain || onChain.type !== TokenType.GRC20 || onChain.decimals !== token.decimals || !symbol || !name) {
    return null;
  }

  return { ...token, symbol, name };
};
