import { WalletResponseExecuteType, WalletResponseStatus } from '../../../core/types';
import type {
  AdenaCosmos,
  AdenaWallet,
  CosmosKey,
  EnableCosmosResponse,
  GetCosmosKeyResponse,
  SendCosmosTxResponse,
  SignCosmosAminoResponse,
  SignCosmosDirectResponse,
} from '../types';

describe('AdenaWallet.cosmos type surface', () => {
  it('accepts objects without cosmos (backward compat)', () => {
    const wallet = {
      AddEstablish: vi.fn(),
      GetAccount: vi.fn(),
      GetNetwork: vi.fn(),
      SwitchNetwork: vi.fn(),
      AddNetwork: vi.fn(),
      SignTx: vi.fn(),
      SignDocument: vi.fn(),
      DoContract: vi.fn(),
      CreateMultisigAccount: vi.fn(),
      CreateMultisigTransaction: vi.fn(),
      SignMultisigTransaction: vi.fn(),
      BroadcastMultisigTransaction: vi.fn(),
      On: vi.fn(),
    } as unknown as AdenaWallet;

    expect(wallet.cosmos).toBeUndefined();
  });

  it('accepts a cosmos implementation conforming to AdenaCosmos', async () => {
    const cosmosKey: CosmosKey = {
      name: 'acc',
      algo: 'secp256k1',
      pubKey: new Uint8Array([1, 2, 3]),
      address: new Uint8Array([4, 5, 6]),
      bech32Address: 'atone1xxxx',
      isNanoLedger: false,
    };

    const enableResponse: EnableCosmosResponse = {
      code: 0,
      status: WalletResponseStatus.SUCCESS,
      type: WalletResponseExecuteType.ENABLE_COSMOS,
      message: 'Enable Cosmos',
      data: null,
    };

    const getKeyResponse: GetCosmosKeyResponse = {
      code: 0,
      status: WalletResponseStatus.SUCCESS,
      type: WalletResponseExecuteType.GET_COSMOS_KEY,
      message: 'Get Cosmos Key',
      data: cosmosKey,
    };

    const signAminoResponse: SignCosmosAminoResponse = {
      code: 0,
      status: WalletResponseStatus.SUCCESS,
      type: WalletResponseExecuteType.SIGN_COSMOS_AMINO,
      message: 'Sign Cosmos Amino',
      data: {
        signed: {
          chain_id: 'atomone-1',
          account_number: '1',
          sequence: '0',
          fee: { amount: [{ denom: 'uatone', amount: '1' }], gas: '200000' },
          msgs: [],
          memo: '',
        },
        signature: {
          pub_key: { type: 'tendermint/PubKeySecp256k1', value: 'AAAA' },
          signature: 'BBBB',
        },
      },
    };

    const signDirectResponse: SignCosmosDirectResponse = {
      code: 0,
      status: WalletResponseStatus.SUCCESS,
      type: WalletResponseExecuteType.SIGN_COSMOS_DIRECT,
      message: 'Sign Cosmos Direct',
      data: {
        signed: {
          bodyBytes: new Uint8Array([1]),
          authInfoBytes: new Uint8Array([2]),
          chainId: 'atomone-1',
          accountNumber: 1n,
        },
        signature: {
          pub_key: { type: 'tendermint/PubKeySecp256k1', value: 'AAAA' },
          signature: 'BBBB',
        },
      },
    };

    const sendTxResponse: SendCosmosTxResponse = {
      code: 0,
      status: WalletResponseStatus.SUCCESS,
      type: WalletResponseExecuteType.SEND_COSMOS_TX,
      message: 'Send Cosmos Transaction',
      data: { txhash: 'DEAD', code: 0, rawLog: '', height: 1 },
    };

    const cosmos: AdenaCosmos = {
      version: '1.0.0',
      enable: vi.fn().mockResolvedValue(enableResponse),
      getKey: vi.fn().mockResolvedValue(getKeyResponse),
      signAmino: vi.fn().mockResolvedValue(signAminoResponse),
      signDirect: vi.fn().mockResolvedValue(signDirectResponse),
      sendTx: vi.fn().mockResolvedValue(sendTxResponse),
      getOfflineSigner: vi.fn(),
      getOfflineSignerOnlyAmino: vi.fn(),
      getOfflineSignerAuto: vi.fn().mockResolvedValue({
        getAccounts: vi.fn(),
        signAmino: vi.fn(),
      }),
    };

    await cosmos.enable('atomone-1');
    await cosmos.enable(['atomone-1', 'atomone-testnet-1']);
    const key = await cosmos.getKey('atomone-1');
    const auto = await cosmos.getOfflineSignerAuto('atomone-1');

    expect(cosmos.enable).toHaveBeenCalledTimes(2);
    expect(key.status).toBe(WalletResponseStatus.SUCCESS);
    expect(key.data?.bech32Address).toBe('atone1xxxx');
    expect(typeof auto.getAccounts).toBe('function');
  });
});
