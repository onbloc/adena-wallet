import {
  WalletResponse,
  WalletResponseExecuteType,
  WalletResponseFailureType,
  WalletResponseStatus,
  WalletResponseType,
} from '@adena-wallet/sdk';
import {
  serializeSignDoc,
  serializeTxBytes,
} from '@common/utils/cosmos-serialize';
import {
  getSignArbitraryParamsError,
  validateChainId,
  validateFee,
  validateMultisigSigners,
  validateMultisigThreshold,
  validateTransactionDocumentFee,
  validateTransactionDocumentMessages,
} from '@common/validation';
import {
  validateDoContractRequest,
  validateTransactionMessageOfAddPkg,
  validateTransactionMessageOfBankSend,
  validateTransactionMessageOfCreateSession,
  validateTransactionMessageOfEnablePackage,
  validateTransactionMessageOfRejectPackage,
  validateTransactionMessageOfRevokeAllSessions,
  validateTransactionMessageOfRevokeSession,
  validateTransactionMessageOfRun,
  validateTransactionMessageOfVmCall,
} from '@common/validation/validation-message';
import type { StdSignDoc } from '@cosmjs/amino';
import { MsgEndpoint } from '@gnolang/gno-js-client';
import {
  AddEstablishResponse,
  AddNetworkParams,
  AddNetworkResponse,
  BroadcastMode,
  BroadcastMultisigTransactionResponse,
  ContractOptions,
  CosmosResponseExecuteType,
  CreateMultisigAccountParams,
  CreateMultisigAccountResponse,
  CreateMultisigTransactionParams,
  CreateMultisigTransactionResponse,
  DoContractResponse,
  EnableCosmosResponse,
  GetAccountResponse,
  GetCosmosKeyResponse,
  GetNetworkResponse,
  MultisigTransactionDocument,
  SendCosmosTxResponse,
  SignArbitraryExecuteType,
  SignArbitraryParams,
  SignArbitraryResponse,
  Signature,
  SignCosmosAminoResponse,
  SignCosmosDirectResponse,
  SignMultisigTransactionResponse,
  SignTxResponse,
  SwitchNetworkResponse,
  TransactionParams,
} from '@inject/types';
import {
  MSG_CREATE_SESSION_ENDPOINT,
  MSG_REVOKE_ALL_SESSIONS_ENDPOINT,
  MSG_REVOKE_SESSION_ENDPOINT,
} from 'adena-module';
import type { SignDoc } from 'cosmjs-types/cosmos/tx/v1beta1/tx';
import { v4 as uuidv4 } from 'uuid';

import { InjectionMessage, InjectionMessageInstance } from '../message';

type Params = { [key in string]: any };

export class AdenaExecutor {
  private eventKey;

  private isListen;

  private eventMessage: InjectionMessage | undefined;

  private resolver: ((message: WalletResponse<unknown>) => void) | undefined;

  private messages: {
    [key in string]: { request: InjectionMessage; response: InjectionMessage | undefined };
  } = {};

  private static instance: AdenaExecutor | undefined = new AdenaExecutor();

  constructor() {
    this.eventKey = uuidv4();
    this.isListen = false;
  }

  public static getInstance = (): AdenaExecutor => {
    if (!AdenaExecutor.instance) {
      AdenaExecutor.instance = new AdenaExecutor();
    }
    if (!AdenaExecutor.instance.isListen) {
      AdenaExecutor.instance.listen();
    }
    return AdenaExecutor.instance;
  };

  public addEstablish = (
    name?: string,
    chainIds?: string | string[],
  ): Promise<AddEstablishResponse> => {
    const eventMessage = AdenaExecutor.createEventMessage(WalletResponseExecuteType.ADD_ESTABLISH, {
      name: name ?? 'Unknown',
      chainIds,
    });
    return this.sendEventMessage<Record<string, never>>(eventMessage);
  };

  public doContract = (
    params: TransactionParams,
    options?: ContractOptions,
  ): Promise<DoContractResponse> => {
    const result = this.validateContractMessage(params);
    if (result) {
      return this.sendEventMessage(result);
    }

    const { withNotification, isVisibleResult } = options ?? {};
    const eventMessage = AdenaExecutor.createEventMessage(
      WalletResponseExecuteType.DO_CONTRACT,
      { ...params, isVisibleResult },
      withNotification,
    );
    return this.sendEventMessage(eventMessage);
  };

  public getAccount = (): Promise<GetAccountResponse> => {
    const eventMessage = AdenaExecutor.createEventMessage(WalletResponseExecuteType.GET_ACCOUNT);
    return this.sendEventMessage(eventMessage);
  };

  public getNetwork = (): Promise<GetNetworkResponse> => {
    const eventMessage = AdenaExecutor.createEventMessage(WalletResponseExecuteType.GET_NETWORK);
    return this.sendEventMessage(eventMessage);
  };

  public signAmino = (params: TransactionParams): Promise<WalletResponse<unknown>> => {
    const result = this.validateContractMessage(params);
    if (result) {
      return this.sendEventMessage(result);
    }
    const eventMessage = AdenaExecutor.createEventMessage(
      WalletResponseExecuteType.SIGN_AMINO,
      params,
    );
    return this.sendEventMessage(eventMessage);
  };

  public signTx = (params: TransactionParams): Promise<SignTxResponse> => {
    const result = this.validateContractMessage(params);
    if (result) {
      return this.sendEventMessage(result);
    }
    const eventMessage = AdenaExecutor.createEventMessage(
      WalletResponseExecuteType.SIGN_TX,
      params,
    );
    return this.sendEventMessage(eventMessage);
  };

  public signArbitrary = (params: SignArbitraryParams): Promise<SignArbitraryResponse> => {
    const error = getSignArbitraryParamsError(params);
    if (error) {
      return this.sendEventMessage(
        InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT, { error }),
      );
    }

    // Only the validated fields travel onward. Spreading `params` would carry
    // any extra field a dApp attached into the popup URL, which is the budget
    // MAX_ARBITRARY_MESSAGE_BYTES exists to protect.
    return this.sendEventMessage(
      AdenaExecutor.createSignArbitraryEventMessage(SignArbitraryExecuteType.SIGN_ARBITRARY, {
        signer: params.signer,
        data: params.data,
        purpose: params.purpose,
      }),
    );
  };

  public createMultisigAccount = (
    params: CreateMultisigAccountParams,
  ): Promise<CreateMultisigAccountResponse> => {
    const result = this.validateCreateMultisigAccount(params);
    if (result) {
      return this.sendEventMessage(result);
    }

    const eventMessage = AdenaExecutor.createEventMessage(
      WalletResponseExecuteType.CREATE_MULTISIG_ACCOUNT,
      params,
    );

    return this.sendEventMessage(eventMessage);
  };

  public createMultisigTransaction = (
    params: CreateMultisigTransactionParams,
    withSaveFile = false,
  ): Promise<CreateMultisigTransactionResponse> => {
    const result = this.validateCreateMultisigTransaction(params);
    if (result) {
      return this.sendEventMessage(result);
    }

    const eventMessage = AdenaExecutor.createEventMessage(
      WalletResponseExecuteType.CREATE_MULTISIG_TRANSACTION,
      { ...params, withSaveFile },
    );

    return this.sendEventMessage(eventMessage);
  };

  public signMultisigTransaction = (
    multisigDocument: MultisigTransactionDocument,
    multisigSignatures?: Signature[],
    withSaveFile = false,
  ): Promise<SignMultisigTransactionResponse> => {
    const result = this.validateMultisigTransaction(multisigDocument);
    if (result) {
      return this.sendEventMessage(result);
    }

    const eventMessage = AdenaExecutor.createEventMessage(
      WalletResponseExecuteType.SIGN_MULTISIG_TRANSACTION,
      { multisigDocument, multisigSignatures, withSaveFile },
    );

    return this.sendEventMessage(eventMessage);
  };

  public broadcastMultisigTransaction = (
    multisigDocument: MultisigTransactionDocument,
    multisigSignatures?: Signature[],
    options?: ContractOptions,
  ): Promise<BroadcastMultisigTransactionResponse> => {
    const result = this.validateMultisigTransaction(multisigDocument);
    if (result) {
      return this.sendEventMessage(result);
    }

    const { withNotification, isVisibleResult } = options ?? {};
    const eventMessage = AdenaExecutor.createEventMessage(
      WalletResponseExecuteType.BROADCAST_MULTISIG_TRANSACTION,
      { multisigDocument, multisigSignatures, isVisibleResult },
      withNotification,
    );

    return this.sendEventMessage(eventMessage);
  };

  public addNetwork = (chain: AddNetworkParams): Promise<AddNetworkResponse> => {
    const eventMessage = AdenaExecutor.createEventMessage(WalletResponseExecuteType.ADD_NETWORK, {
      ...chain,
    });
    return this.sendEventMessage(eventMessage);
  };

  public switchNetwork = (chainId: string): Promise<SwitchNetworkResponse> => {
    const eventMessage = AdenaExecutor.createEventMessage(
      WalletResponseExecuteType.SWITCH_NETWORK,
      { chainId },
    );
    return this.sendEventMessage(eventMessage);
  };

  public enableCosmos = (chainIds: string | string[]): Promise<EnableCosmosResponse> => {
    return this.sendEventMessage(
      AdenaExecutor.createCosmosEventMessage(CosmosResponseExecuteType.ENABLE_COSMOS, {
        chainIds,
      }),
    );
  };

  public getCosmosKey = (chainId: string): Promise<GetCosmosKeyResponse> => {
    return this.sendEventMessage(
      AdenaExecutor.createCosmosEventMessage(CosmosResponseExecuteType.GET_COSMOS_KEY, {
        chainId,
      }),
    );
  };

  public signCosmosAmino = (
    chainId: string,
    signer: string,
    signDoc: StdSignDoc,
  ): Promise<SignCosmosAminoResponse> => {
    return this.sendEventMessage(
      AdenaExecutor.createCosmosEventMessage(CosmosResponseExecuteType.SIGN_COSMOS_AMINO, {
        chainId,
        signer,
        signDoc,
      }),
    );
  };

  public signCosmosDirect = (
    chainId: string,
    signer: string,
    signDoc: SignDoc,
  ): Promise<SignCosmosDirectResponse> => {
    return this.sendEventMessage(
      AdenaExecutor.createCosmosEventMessage(CosmosResponseExecuteType.SIGN_COSMOS_DIRECT, {
        chainId,
        signer,
        signDoc: serializeSignDoc(signDoc),
      }),
    );
  };

  public sendCosmosTx = (
    chainId: string,
    tx: Uint8Array,
    mode: BroadcastMode,
  ): Promise<SendCosmosTxResponse> => {
    return this.sendEventMessage(
      AdenaExecutor.createCosmosEventMessage(CosmosResponseExecuteType.SEND_COSMOS_TX, {
        chainId,
        tx: serializeTxBytes(tx),
        mode,
      }),
    );
  };

  /**
   * Validates an array of transaction messages.
   * Calls appropriate validation functions based on each message type to verify the format.
   *
   * @param messages - Array of transaction messages to validate
   * @returns InjectionMessage on validation failure, undefined on success
   */
  private validateMessages = (messages: any[]): InjectionMessage | undefined => {
    for (const message of messages) {
      const messageData = message?.type
        ? message
        : {
            type: message['@type'],
            value: message,
          };
      switch (messageData.type) {
        case '/bank.MsgSend':
          if (!validateTransactionMessageOfBankSend(messageData)) {
            return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT);
          }
          break;
        case '/vm.m_call':
          if (!validateTransactionMessageOfVmCall(messageData)) {
            return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT);
          }
          break;
        case '/vm.m_addpkg':
          if (!validateTransactionMessageOfAddPkg(messageData)) {
            return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT);
          }
          break;
        case '/vm.m_run':
          if (!validateTransactionMessageOfRun(messageData)) {
            return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT);
          }
          break;
        case MsgEndpoint.MSG_ENABLE_PKG:
          if (!validateTransactionMessageOfEnablePackage(messageData)) {
            return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT);
          }
          break;
        case MsgEndpoint.MSG_REJECT_PKG:
          if (!validateTransactionMessageOfRejectPackage(messageData)) {
            return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT);
          }
          break;
        case MSG_CREATE_SESSION_ENDPOINT:
          if (!validateTransactionMessageOfCreateSession(messageData)) {
            return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT);
          }
          break;
        case MSG_REVOKE_SESSION_ENDPOINT:
          if (!validateTransactionMessageOfRevokeSession(messageData)) {
            return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT);
          }
          break;
        case MSG_REVOKE_ALL_SESSIONS_ENDPOINT:
          if (!validateTransactionMessageOfRevokeAllSessions(messageData)) {
            return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT);
          }
          break;
        default:
          return InjectionMessageInstance.failure(WalletResponseFailureType.UNSUPPORTED_TYPE);
      }
    }
    return undefined;
  };

  /**
   * Validates CreateMultisigAccountParams.
   * Verifies signers array and threshold value.
   *
   * @param params - The CreateMultisigAccountParams object to validate
   * @returns InjectionMessage on validation failure, undefined on success
   */
  private validateCreateMultisigAccount = (
    params: CreateMultisigAccountParams,
  ): InjectionMessage | undefined => {
    if (!params) {
      return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT);
    }

    if (!validateMultisigSigners(params.signers)) {
      return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_MULTISIG_SIGNERS);
    }

    if (!validateMultisigThreshold(params.threshold, params.signers.length)) {
      return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_MULTISIG_THRESHOLD);
    }

    return undefined;
  };

  /**
   * Validates CreateMultisigDocumentParams.
   * Verifies signers array, threshold value, chain_id, fee structure, and msgs array.
   *
   * @param params - The CreateMultisigDocumentParams object to validate
   * @returns InjectionMessage on validation failure, undefined on success
   */
  private validateCreateMultisigTransaction = (
    params: CreateMultisigTransactionParams,
  ): InjectionMessage | undefined => {
    if (!params) {
      return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT);
    }

    if (!validateFee(params.fee)) {
      return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT);
    }

    if (!validateTransactionDocumentMessages(params.messages)) {
      return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT);
    }

    return this.validateMessages(params.messages);
  };

  /**
   * Validates SignMultisigTransactionDocument.
   * Verifies multisig document structure, transaction data,
   * chainId, accountNumber, sequence, fee structure, and msgs array.
   *
   * @param multisigDocument - The MultisigTransactionDocument object to validate
   * @returns InjectionMessage on validation failure, undefined on success
   */
  private validateMultisigTransaction = (
    multisigDocument: MultisigTransactionDocument,
  ): InjectionMessage | undefined => {
    if (!multisigDocument) {
      return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT, {
        message: 'Multisig document is missing.',
      });
    }

    if (!multisigDocument.tx) {
      return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT, {
        message: 'Transaction (tx) is missing in multisig document.',
      });
    }

    if (!validateChainId(multisigDocument.chainId)) {
      return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT, {
        message: 'Invalid or unsupported chainId.',
      });
    }

    if (!multisigDocument.accountNumber || typeof multisigDocument.accountNumber !== 'string') {
      return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT, {
        message: 'accountNumber is missing or not a string.',
      });
    }

    if (!multisigDocument.sequence || typeof multisigDocument.sequence !== 'string') {
      return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT, {
        message: 'sequence is missing or not a string.',
      });
    }

    if (!validateTransactionDocumentFee(multisigDocument.tx.fee)) {
      return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT, {
        message: 'Invalid transaction fee format.',
      });
    }

    if (!validateTransactionDocumentMessages(multisigDocument.tx.msg)) {
      return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT, {
        message: 'Invalid or missing transaction messages (msgs).',
      });
    }

    return this.validateMessages(multisigDocument.tx.msg);
  };

  private validateContractMessage = (params: TransactionParams): InjectionMessage | undefined => {
    if (!validateDoContractRequest(params)) {
      return InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT);
    }

    return this.validateMessages(params.messages);
  };

  private sendEventMessage = <T = unknown>(
    eventMessage: InjectionMessage,
  ): Promise<WalletResponse<T>> => {
    this.listen();
    this.eventMessage = {
      ...eventMessage,
      protocol: window.location.protocol,
      hostname: window.location.hostname,
      key: this.eventKey,
    };

    try {
      window.postMessage(this.eventMessage, window.location.origin);
    }
    catch (error) {
      console.warn(error);
    }
    this.messages[this.eventKey] = {
      request: this.eventMessage,
      response: undefined,
    };

    return new Promise<WalletResponse<T>>((resolver) => {
      this.resolver = resolver as (message: WalletResponse<unknown>) => void;
    }).finally(() => this.unlisten());
  };

  private listen = (): void => {
    if (this.isListen) {
      return;
    }
    this.isListen = true;
    window.addEventListener('message', this.messageHandler, true);
  };

  public unlisten = (): void => {
    this.isListen = false;
    window.removeEventListener('message', this.messageHandler, true);
  };

  private static createEventMessage = (
    type: WalletResponseType,
    params?: Params,
    withNotification?: boolean,
  ): InjectionMessage => {
    return InjectionMessageInstance.request(type, params, undefined, withNotification);
  };

  // TODO: fold this into `createEventMessage` once `@adena-wallet/sdk` is
  // updated to add Cosmos entries to `WalletMessageInfo`. Until then the SDK
  // lookup table has no row for these request types, so
  // `InjectionMessageInstance.request` would throw on destructure, so we build
  // the `InjectionMessage` literal directly as a temporary workaround.
  // Same stand-in as `createCosmosEventMessage` below: the SDK's
  // `WalletMessageInfo` has no SIGN_ARBITRARY row yet, so
  // `InjectionMessageInstance.request` would throw on destructure.
  private static createSignArbitraryEventMessage = (
    type: SignArbitraryExecuteType,
    params: Params,
  ): InjectionMessage => {
    return {
      code: 0,
      type: type as unknown as WalletResponseType,
      status: 'request',
      message: '',
      data: params,
      withNotification: true,
    };
  };

  private static createCosmosEventMessage = (
    type: CosmosResponseExecuteType,
    params: Params,
  ): InjectionMessage => {
    return {
      code: 0,
      type: type as unknown as WalletResponseType,
      status: 'request',
      message: '',
      data: params,
      withNotification: true,
    };
  };

  private messageHandler = (event: MessageEvent<InjectionMessage>): void => {
    if (event.origin !== window.location.origin) {
      console.warn(`Untrusted origin: ${event.origin}`);
      return;
    }

    const eventData = event.data;
    if (eventData.status) {
      const { key, status, data, code, message, type } = eventData;
      if (key === this.eventKey) {
        switch (eventData.status) {
          case 'response':
            break;
          case 'success':
            this.unlisten();
            this.resolver
            && this.resolver({
              status: status as WalletResponseStatus,
              data,
              code,
              message,
              type,
            });
            break;
          case 'failure':
            this.unlisten();
            this.resolver
            && this.resolver({
              status: status as WalletResponseStatus,
              data,
              code,
              message,
              type,
            });
            break;
          default:
            break;
        }
      }
    }
  };
}
