import { fromBase64 } from '@cosmjs/encoding';

import { AppError, AppErrorCode } from '../../../core/errors';
import { ChainFamily, Network } from '../../../domain/network';
import { Token, TokenType } from '../../../domain/token';
import { OnblocApiClient } from '../../../infrastructure/http/onbloc-api.client';
import { getGrc20CallLayout, getGrc20RegistryConfig, getNativeTokenFor, getWrappedNativeTokenPath, withWrappedNativeDecimals } from '../../../resources';
import { parseCoin } from '../../../utils/amount';
import { ApproveParams, AssetRepository, BuiltTransfer, RegistryPage, TransferParams } from '../asset-repository';
import { verifyChainToken } from './gno-chain-token';
import { GnoGrc20Registry } from './gno-grc20-registry';
import { buildGrc20ApproveMessage, buildGrc20TransferMessage } from './gno-grc20-transfer';
import { GnoMessage, GnoMessageType } from './gno-messages';
import { GnoProviderFactory } from './gno-provider';
import { parseRegistryKey, stripTokenSequence } from './gno-token-key';
import { GnoTokenResourceRepository } from './gno-token-resource.repository';

// Curated resource metadata (name, image, links) wins over bare on-chain metadata.
const overlay = (token: Token, curated: Token[]): Token => {
  const match = curated.find(item => item.id === token.id);

  return match ? { ...token, ...match } : token;
};

export class GnoAssetRepository implements AssetRepository<GnoMessage> {
  readonly family = ChainFamily.GNO;

  constructor(
    private readonly providerFactory: GnoProviderFactory,
    private readonly tokenResources: GnoTokenResourceRepository,
    private readonly registry: GnoGrc20Registry,
    private readonly api: OnblocApiClient,
  ) {}

  // Rejects when the GRC20 list is unavailable, so callers do not mistake it for delistings.
  async getCuratedTokens(network: Network): Promise<Token[]> {
    const list = await this.tokenResources.get(network);

    if (!list.complete) {
      throw new AppError(AppErrorCode.NETWORK_ERROR, 'The token list is unavailable');
    }

    return list.tokens;
  }

  // Metadata overlay only: whatever part of the list loaded is good enough.
  private async curatedOverlay(network: Network): Promise<Token[]> {
    return (await this.tokenResources.get(network)).tokens;
  }

  async findToken(tokenId: string, network: Network): Promise<Token | null> {
    const onChain = await this.findChainToken(tokenId, network);

    return onChain && onChain.type === TokenType.GRC20 ? overlay(onChain, await this.curatedOverlay(network)) : onChain;
  }

  async findChainToken(tokenId: string, network: Network): Promise<Token | null> {
    const native = getNativeTokenFor(network);

    if (tokenId === native.id) {
      return native;
    }

    if (!parseRegistryKey(tokenId)) {
      return null;
    }

    const [onChain] = await this.registry.getTokens(network, [tokenId]);

    return onChain ?? null;
  }

  async searchRegistry(network: Network, offset: number, limit: number): Promise<RegistryPage> {
    const { keys, total } = await this.registry.listKeys(network, offset, limit);
    const curated = await this.curatedOverlay(network);
    const tokens = await this.registry.getTokens(network, keys);

    return { tokens: tokens.map(token => overlay(token, curated)), total };
  }

  // Held GRC20 tokens come from the account API; networks without an API discover nothing.
  async discoverHeldTokens(address: string, network: Network): Promise<Token[]> {
    if (!network.apiUrl) {
      return [];
    }

    const [assets, curated] = await Promise.all([
      this.api.getAccountAssets(network.apiUrl, address),
      this.curatedOverlay(network),
    ]);

    return assets
      .filter(asset => asset.tokenType.toUpperCase() === 'GRC20')
      .map((asset): Token | null => {
        const id = asset.tokenKey ?? stripTokenSequence(asset.tokenId);
        const parsed = parseRegistryKey(id);

        if (!parsed) {
          return null;
        }

        return withWrappedNativeDecimals(overlay({
          id,
          networkId: network.id,
          family: ChainFamily.GNO,
          type: TokenType.GRC20,
          name: asset.name,
          symbol: asset.symbol,
          decimals: asset.decimals,
          pkgPath: asset.packagePath || parsed.pkgPath,
          imageUrl: asset.logoUrl ?? undefined,
          isNative: false,
        }, curated), network);
      })
      .filter((token): token is Token => token !== null);
  }

  async getBalances(address: string, tokens: Token[], network: Network): Promise<Record<string, string>> {
    const balances: Record<string, string> = {};
    const natives = tokens.filter(token => token.type === TokenType.NATIVE);
    const grc20Keys = tokens.filter(token => token.type === TokenType.GRC20).map(token => token.id);

    if (natives.length > 0) {
      const provider = await this.providerFactory(network.rpcUrl);
      const response = await provider.abciQuery({ path: `bank/balances/${address}`, data: new Uint8Array(), height: 0, prove: false });
      const data = response.response.ResponseBase.Data;
      const text = data ? new TextDecoder().decode(fromBase64(data)) : '""';
      let coins = text;

      try {
        coins = JSON.parse(text);
      }
      catch {
        // Older nodes return the bare coin string.
      }

      const parsed = String(coins).split(',').map(parseCoin);

      natives.forEach((token) => {
        balances[token.id] = parsed.find(coin => coin?.denom === token.denom)?.amount ?? '0';
      });
    }

    if (grc20Keys.length > 0) {
      const grc20 = await this.registry.getBalances(network, address, grc20Keys);

      grc20Keys.forEach((key) => {
        balances[key] = grc20[key] ?? '0';
      });
    }

    return balances;
  }

  async buildTransfer({ network, fromAddress, toAddress, token, amount }: TransferParams): Promise<BuiltTransfer<GnoMessage>> {
    if (token.type === TokenType.NATIVE) {
      return {
        messages: [{
          type: GnoMessageType.BANK_MSG_SEND,
          value: { from_address: fromAddress, to_address: toAddress, amount: `${amount}${token.denom}` },
        }],
        token,
      };
    }

    // The review formats the raw amount with the token's decimals and names it by its symbol, so both come from the chain.
    const verified = await verifyChainToken(token, network, getWrappedNativeTokenPath(network.chainId), () => this.findChainToken(token.id, network));

    if (!verified) {
      throw new AppError(AppErrorCode.INVALID_TOKEN, `${token.symbol} details don’t match the chain. Sending is blocked for this token.`);
    }

    const { routes } = await this.tokenResources.get(network).catch(() => ({ routes: {} as Record<string, never> }));

    return {
      messages: [buildGrc20TransferMessage({
        caller: fromAddress,
        registryKey: verified.id,
        toAddress,
        amount,
        route: routes[verified.id]?.transfer,
        layout: getGrc20CallLayout(network.chainId, verified.id),
        config: getGrc20RegistryConfig(network.chainId),
      })],
      token: verified,
    };
  }

  async buildApproveMessages({ network, fromAddress, spenderAddress, token, amount }: ApproveParams): Promise<GnoMessage[]> {
    if (token.type === TokenType.NATIVE) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'Native coins cannot be approved');
    }

    const { routes } = await this.tokenResources.get(network).catch(() => ({ routes: {} as Record<string, never> }));

    return [buildGrc20ApproveMessage({
      caller: fromAddress,
      registryKey: token.id,
      spender: spenderAddress,
      amount,
      route: routes[token.id]?.approve,
      layout: getGrc20CallLayout(network.chainId, token.id),
      config: getGrc20RegistryConfig(network.chainId),
    })];
  }
}
