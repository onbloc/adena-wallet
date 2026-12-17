import { makeResponseMessage, readArbitrarySignDoc, withMessage } from '../../core';
import { WalletProvider } from '../../core/providers';
import { AccountInfo, NetworkInfo, WalletResponseFailureType, WalletResponseSuccessType } from '../../core/types';
import {
  AddEstablishOptions,
  AddEstablishResponse,
  AddNetworkOptions,
  AddNetworkResponse,
  BroadcastMultisigTransactionOptions,
  BroadcastMultisigTransactionResponse,
  BroadcastTransactionOptions,
  BroadcastTransactionResponse,
  CreateMultisigAccountOptions,
  CreateMultisigAccountResponse,
  CreateMultisigTransactionOptions,
  CreateMultisigTransactionResponse,
  GetAccountResponse,
  GetNetworkResponse,
  IsConnectedResponse,
  OnChangeAccountOptions,
  OnChangeAccountResponse,
  OnChangeNetworkOptions,
  OnChangeNetworkResponse,
  SignArbitraryOptions,
  SignArbitraryResponse,
  SignMultisigTransactionOptions,
  SignMultisigTransactionResponse,
  SignTransactionOptions,
  SignTransactionResponse,
  SwitchNetworkOptions,
  SwitchNetworkResponse,
} from '../../core/types/methods';
import { isSuccessType, mapResponseByAdenaResponse, mapTxToTransactionParams } from './mapper.utils';
import { AdenaWallet } from './types';

// The {signer, data} document an extension that predates the sign-data format signs.
function isLegacyArbitrarySignDoc(signed: unknown): boolean {
  const value = (signed as { msgs?: { value?: unknown }[] } | null | undefined)?.msgs?.[0]?.value;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const { signer, data, origin, purpose } = value as Record<string, unknown>;
  return typeof signer === 'string' && typeof data === 'string' && origin === undefined && purpose === undefined;
}

export class AdenaWalletProvider implements WalletProvider {
  private getAdena(): AdenaWallet {
    if (!window) {
      throw new Error('Window not initialized');
    }

    const adena = window.adena;

    // Check if adena is installed as an extension
    if (!adena) {
      throw new Error('Adena not installed');
    }
    return adena;
  }

  async isConnected(): Promise<IsConnectedResponse> {
    return makeResponseMessage<boolean>(WalletResponseFailureType.UNSUPPORTED_TYPE, false);
  }

  async addEstablish(options: AddEstablishOptions): Promise<AddEstablishResponse> {
    const adena = this.getAdena();
    const name = options.siteName || '';
    const response = await adena.AddEstablish(name, options.chainIds);
    const succeed
      = isSuccessType(response.type) || response.type === WalletResponseFailureType.ALREADY_CONNECTED.toString();

    if (succeed) {
      return makeResponseMessage<boolean>(WalletResponseSuccessType.CONNECTION_SUCCESS, succeed);
    }
    return mapResponseByAdenaResponse(response, false);
  }

  async getAccount(): Promise<GetAccountResponse> {
    const adena = this.getAdena();
    const response = await adena.GetAccount();
    const accountInfo: AccountInfo = {
      ...response.data,
    };

    return mapResponseByAdenaResponse<AccountInfo>(response, accountInfo);
  }

  async getNetwork(): Promise<GetNetworkResponse> {
    const adena = this.getAdena();
    const response = await adena.GetNetwork();
    const networkInfo: NetworkInfo = response.data;

    return mapResponseByAdenaResponse<NetworkInfo>(response, networkInfo);
  }

  async switchNetwork(options: SwitchNetworkOptions): Promise<SwitchNetworkResponse> {
    const adena = this.getAdena();
    const response = await adena.SwitchNetwork(options.chainId);

    return mapResponseByAdenaResponse(response);
  }

  async addNetwork(options: AddNetworkOptions): Promise<AddNetworkResponse> {
    const adena = this.getAdena();
    const response = await adena.AddNetwork(options);

    return mapResponseByAdenaResponse(response);
  }

  async signTransaction(options: SignTransactionOptions): Promise<SignTransactionResponse> {
    const adena = this.getAdena();
    const response = await adena.SignTx(mapTxToTransactionParams(options.tx));

    return mapResponseByAdenaResponse(response, response.data);
  }

  async broadcastTransaction(options: BroadcastTransactionOptions): Promise<BroadcastTransactionResponse> {
    const adena = this.getAdena();
    const response = await adena.DoContract(mapTxToTransactionParams(options.tx));
    const transactionResult = response.data;

    return mapResponseByAdenaResponse(response, transactionResult);
  }

  async signArbitrary(options: SignArbitraryOptions): Promise<SignArbitraryResponse> {
    const adena = this.getAdena();
    if (!adena.SignArbitrary) {
      return withMessage(
        makeResponseMessage(WalletResponseFailureType.UNSUPPORTED_TYPE),
        'This Adena version does not support SignArbitrary. Please update Adena.',
      );
    }

    const response = await adena.SignArbitrary({
      signer: options.signer,
      data: options.data,
      purpose: options.purpose,
    });

    // An extension that predates the sign-data format ignores `purpose` and
    // signs the legacy {signer, data} document, which no verifier accepts.
    if (isSuccessType(response.type)) {
      const { content, error } = readArbitrarySignDoc(response.data?.signed);
      const mismatch = content
        ? (['signer', 'data', 'purpose'] as const).find(key => content[key] !== options[key])
        : undefined;
      if (!content || mismatch) {
        return withMessage(
          makeResponseMessage(WalletResponseFailureType.UNSUPPORTED_TYPE),
          content
            ? `Adena returned a proof whose ${mismatch} differs from the request.`
            : isLegacyArbitrarySignDoc(response.data?.signed)
              ? `This Adena version does not sign the gno sign-data format. Please update Adena. (${error})`
              : `Adena returned a proof that verifiers refuse: ${error}. Please update Adena.`,
        );
      }
    }

    // The extension names the reason of a refusal in `data.error`.
    const reason = (response.data as { error?: unknown } | undefined)?.error;
    return withMessage(
      mapResponseByAdenaResponse(response, response.data),
      isSuccessType(response.type) || typeof reason !== 'string' ? null : reason,
    );
  }

  async createMultisigAccount(options: CreateMultisigAccountOptions): Promise<CreateMultisigAccountResponse> {
    const adena = this.getAdena();
    const response = await adena.CreateMultisigAccount(options);

    return mapResponseByAdenaResponse(response, response.data);
  }

  async createMultisigTransaction(
    options: CreateMultisigTransactionOptions,
  ): Promise<CreateMultisigTransactionResponse> {
    const adena = this.getAdena();
    const response = await adena.CreateMultisigTransaction(options);

    return mapResponseByAdenaResponse(response, response.data);
  }

  async signMultisigTransaction(options: SignMultisigTransactionOptions): Promise<SignMultisigTransactionResponse> {
    const adena = this.getAdena();

    const { multisigDocument, multisigSignatures } = options;
    const response = await adena.SignMultisigTransaction(multisigDocument, multisigSignatures);

    return mapResponseByAdenaResponse(response, response.data);
  }

  async broadcastMultisigTransaction(
    options: BroadcastMultisigTransactionOptions,
  ): Promise<BroadcastMultisigTransactionResponse> {
    const adena = this.getAdena();
    const { multisigDocument, multisigSignatures } = options;
    const response = await adena.BroadcastMultisigTransaction(multisigDocument, multisigSignatures);

    return mapResponseByAdenaResponse(response, response.data);
  }

  onChangeAccount(options: OnChangeAccountOptions): OnChangeAccountResponse {
    const adena = this.getAdena();
    adena.On('changedAccount', options.callback);
  }

  onChangeNetwork(options: OnChangeNetworkOptions): OnChangeNetworkResponse {
    const adena = this.getAdena();
    adena.On('changedNetwork', options.callback);
  }
}
