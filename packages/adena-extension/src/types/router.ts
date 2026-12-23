import type { AiDepositChain } from '@common/ai/suggestions';
import { SocialKeySetType } from '@common/constants/web3auth.constant';
import type { StdSignDoc } from '@cosmjs/amino';
import { InjectionMessage } from '@inject/message';
import { AddressBookItem } from '@repositories/wallet';
import {
  CreateAccountState,
  GasInfo,
  GRC721CollectionModel,
  GRC721Model,
  TokenBalanceType,
  TokenModel,
  TransactionInfo,
} from '@types';
import { CosmosDocument, Document } from 'adena-module';

export const REGISTER_PATH = 'register.html' as const;
export const SECURITY_PATH = 'security.html' as const;
export const AGENT_SETUP_PATH = 'agent-setup.html' as const;

export enum RoutePath {
  Home = '/',
  Login = '/login',
  Nft = '/nft',
  NftCollection = '/nft/collection',
  NftCollectionAsset = '/nft/collection/assets',
  Staking = '/staking',
  Explore = '/explore',
  History = '/history',
  Create = '/create',
  ForgotPassword = '/login/forgot-password',
  EnterSeedPhrase = '/popup/enter-seed',
  CreatePassword = '/popup/create-password',
  LaunchAdena = '/popup/launch-adena',

  // wallet
  Wallet = '/wallet',
  WalletAccountInitialization = '/wallet/account-initialization',
  WalletSearch = '/wallet/search',
  TransactionDetail = '/wallet/transaction-detail',
  Deposit = '/wallet/deposit',
  Send = '/wallet/send',
  TokenDetails = '/wallet/token-details',
  ApproveLogin = '/approve/wallet/login',
  ApproveSignFailed = '/approve/wallet/sign-failed',
  ApproveTransaction = '/approve/wallet/transaction',
  ApproveTransactionLoading = '/approve/wallet/transaction/loading',
  ApproveTransactionResult = '/approve/wallet/transaction/result',
  ApproveSign = '/approve/wallet/sign',
  ApproveSignLoading = '/approve/wallet/sign/loading',
  ApproveSignTransaction = '/approve/wallet/sign-tx',
  ApproveSignTransactionLoading = '/approve/wallet/sign-tx/loading',
  ApproveSignDocumentLoading = 'approve/wallet/sign-document/loading',
  ApproveSignDocumentFailed = 'approve/wallet/sign-document/failed',
  CreateMultisigAccount = 'approve/wallet/create-multisig-account',
  CreateMultisigTransaction = 'approve/wallet/create-multisig-transaction',
  SignMultisigDocument = 'approve/wallet/sign-multisig-document',
  BroadcastMultisigTransaction = 'approve/wallet/broadcast-multisig-transaction',
  ApproveEstablish = '/approve/wallet/establish',
  ApproveEstablishCosmos = '/approve/wallet/establish-cosmos',
  ApproveSignArbitrary = '/approve/wallet/sign-arbitrary',
  ApproveSignArbitraryLedgerLoading = '/approve/wallet/sign-arbitrary/ledger-loading',
  ApproveSignCosmos = '/approve/wallet/sign-cosmos',
  ApproveSignCosmosLedgerLoading = '/approve/wallet/sign-cosmos/ledger-loading',
  ApproveGetCosmosKey = '/approve/wallet/get-cosmos-key',
  ApproveChangingNetwork = '/approve/wallet/network/change',
  ApproveAddingNetwork = '/approve/wallet/network/add',
  Accounts = '/wallet/accounts',
  AccountDetails = '/wallet/accounts/:accountId',
  ManageToken = '/wallet/manage-token',
  ManageNft = '/wallet/manage-nft',
  ManageTokenAdded = '/wallet/manage-token/added',
  NftTransferInput = '/wallet/nft-transfer-input',
  TransferInput = '/wallet/transfer-input',
  TransferSummary = '/wallet/transfer-summary',
  NftTransferSummary = '/wallet/nft-transfer-summary',
  TransferLedgerLoading = '/wallet/transfer-ledger/loading',
  TransferLedgerCosmosLoading = '/wallet/transfer-ledger/cosmos-loading',
  TransferLedgerReject = '/wallet/transfer-ledger/reject',
  BroadcastTransaction = '/wallet/broadcast-transaction',
  BroadcastMultisigTransactionScreen = '/wallet/broadcast-multiig-transaction',
  SignMultisigTransactionScreen = '/wallet/sign-multisig-transaction',

  // settings
  Setting = '/settings',
  SettingChangePassword = '/settings/change-password',
  ConnectedApps = '/settings/connected-apps',
  ChangeNetwork = '/settings/change-network',
  AddCustomNetwork = '/settings/change-network/add',
  EditCustomNetwork = '/settings/change-network/edit',
  AddressBook = '/settings/address-book',
  AddAddress = '/settings/add-address',
  SecurityPrivacy = '/settings/security-privacy',
  AboutAdena = '/settings/about-adena',
  ManageSessions = '/settings/manage-sessions',
  RevokeSession = '/settings/manage-sessions/revoke',
  RevokeAllSessions = '/settings/manage-sessions/revoke-all',
  RemoveAccount = '/settings/security-privacy/remove-account',
  ResetWallet = '/settings/security-privacy/reset-wallet',
  SettingAutoLockTimer = '/settings/security-privacy/auto-lock-timer',
  SettingAgentConnection = '/settings/agent-connection',

  SettingLabs = '/settings/labs',

  // AI mode
  AiChat = '/ai/chat/:threadId?',
  AiHistory = '/ai/history',

  // web
  WebNotFound = '/web/not-found',
  WebSelectHardWallet = '/web/select-hard-wallet',
  WebConnectLedger = '/web/connect-ledger',
  WebConnectLedgerSelectAccount = '/web/connect-ledger/select-account',
  WebAdvancedOption = '/web/option',
  WebCreatePassword = '/web/create-password',
  WebGoogleLogin = '/web/google-login',
  WebEmailLogin = '/web/email-login',
  WebXLogin = '/web/x-login',
  WebSetupAirgap = '/web/airgap',
  WebSetupMultisig = '/web/multisig',
  WebWalletCreate = '/web/wallet-create',
  WebWalletImport = '/web/wallet-import',
  WebWalletExport = '/web/wallet-export',
  WebWalletAllSet = '/web/all-set',
  WebAccountAddedComplete = '/web/account-added',
  WebQuestionnaire = '/web/questionnaire',
  WebAccountAdd = '/web/account-add',
  WebAccountImport = '/web/account-import',
  WebSessionAdd = '/web/session-add',
  WebAdvancedSetup = '/web/advanced-setup',
}

export type RouteParams = {
  [RoutePath.Home]: null;
  [RoutePath.Login]: null;
  [RoutePath.Nft]: null;
  [RoutePath.NftCollection]: {
    collection: GRC721CollectionModel;
  };
  [RoutePath.WalletAccountInitialization]: null;
  [RoutePath.NftCollectionAsset]: {
    collectionAsset: GRC721Model;
  };
  [RoutePath.Staking]: null;
  [RoutePath.Explore]: null;
  [RoutePath.History]: null;
  [RoutePath.Create]: null;
  [RoutePath.ForgotPassword]: null;
  [RoutePath.EnterSeedPhrase]: {
    from: 'forgot-password' | 'wallet-create';
  } | null;
  [RoutePath.CreatePassword]: CreateAccountState;
  [RoutePath.LaunchAdena]: CreateAccountState;

  // wallet
  [RoutePath.Wallet]: null;
  [RoutePath.WalletSearch]: {
    type: 'deposit' | 'send';
  };
  [RoutePath.TransactionDetail]: {
    transactionInfo: TransactionInfo;
  };
  [RoutePath.Deposit]: {
    type: 'token' | 'wallet';
    token: {
      symbol: string;
      networkId?: string;
    };
  };
  [RoutePath.Send]: null;
  [RoutePath.TokenDetails]: {
    tokenBalance: TokenBalanceType;
  };
  [RoutePath.ApproveLogin]: null;
  [RoutePath.ApproveSignFailed]: null;
  [RoutePath.ApproveTransaction]: null;
  [RoutePath.ApproveTransactionLoading]: {
    document?: Document;
    requestData?: InjectionMessage;
  };
  [RoutePath.ApproveTransactionResult]: {
    response: InjectionMessage;
  };
  [RoutePath.ApproveSign]: null;
  [RoutePath.ApproveSignLoading]: {
    document?: Document;
    requestData?: InjectionMessage;
  };
  [RoutePath.ApproveSignTransaction]: null;
  [RoutePath.ApproveSignTransactionLoading]: {
    document?: Document;
    requestData?: InjectionMessage;
  };
  [RoutePath.ApproveEstablish]: null;
  [RoutePath.ApproveEstablishCosmos]: null;
  [RoutePath.ApproveSignArbitrary]: {
    requestData?: InjectionMessage;
  };
  [RoutePath.ApproveSignArbitraryLedgerLoading]: {
    chainId: string;
    signer: string;
    data: string;
    origin: string;
    purpose: string;
    responseKey: string | undefined;
  };
  [RoutePath.ApproveSignCosmos]: {
    requestData?: InjectionMessage;
  };
  [RoutePath.ApproveSignCosmosLedgerLoading]: {
    signDoc: StdSignDoc;
    responseKey: string | undefined;
  };
  [RoutePath.ApproveGetCosmosKey]: {
    requestData?: InjectionMessage;
  };
  [RoutePath.ApproveChangingNetwork]: null;
  [RoutePath.ApproveAddingNetwork]: null;
  [RoutePath.Accounts]: null;
  [RoutePath.AccountDetails]: null;
  [RoutePath.ManageToken]: null;
  [RoutePath.ManageTokenAdded]: null;
  [RoutePath.ManageNft]: null;
  [RoutePath.NftTransferInput]: {
    collectionAsset: GRC721Model;
  };
  [RoutePath.TransferInput]: {
    tokenBalance: TokenBalanceType;
    isTokenSearch?: boolean;
  };
  [RoutePath.TransferSummary]: {
    isTokenSearch: boolean;
    tokenMetainfo: TokenModel;
    toAddress: string;
    transferAmount: {
      value: string;
      denom: string;
    };
    gasInfo: GasInfo | null;
    memo: string;
    // Populated only when a Ledger loading page navigates back after a
    // successful/failed broadcast — lets TransferSummary enter its RESULT
    // screen (same UX HD/PK transfers already get) without a dedicated
    // Ledger completion page.
    ledgerResult?: {
      status: 'SUCCESS' | 'FAILED';
      hash?: string | null;
      errorMessage?: string | null;
    };
  };
  [RoutePath.NftTransferSummary]: {
    grc721Token: GRC721Model;
    toAddress: string;
    networkFee: {
      value: string;
      denom: string;
    };
    memo: string;
  };
  [RoutePath.TransferLedgerLoading]: {
    document: Document;
    // Original TransferSummary params — carried through so the Ledger
    // loading page can navigate back to TransferSummary with the broadcast
    // result and reuse its existing RESULT screen. Optional because NFT
    // transfers reuse this page but don't have an equivalent result screen
    // on the NFT summary side.
    summary?: RouteParams[RoutePath.TransferSummary];
  };
  [RoutePath.TransferLedgerCosmosLoading]: {
    document: CosmosDocument;
    summary?: RouteParams[RoutePath.TransferSummary];
  };
  [RoutePath.TransferLedgerReject]: {
    title?: string;
    desc?: string;
  } | null;
  [RoutePath.BroadcastTransaction]: null;
  [RoutePath.BroadcastMultisigTransactionScreen]: null;
  [RoutePath.SignMultisigTransactionScreen]: null;

  [RoutePath.Setting]: null;
  [RoutePath.SettingChangePassword]: null;
  [RoutePath.ConnectedApps]: null;
  [RoutePath.ChangeNetwork]: null;
  [RoutePath.AddCustomNetwork]: {
    chainGroup: 'gno' | 'atomone';
  } | null;
  [RoutePath.EditCustomNetwork]: {
    networkId: string;
    chainGroup: 'gno' | 'atomone';
  };
  [RoutePath.AddressBook]: null;
  [RoutePath.AddAddress]: {
    status: 'add' | 'edit';
    curr?: AddressBookItem;
    addressList: AddressBookItem[];
  };
  [RoutePath.SecurityPrivacy]: null;
  [RoutePath.AboutAdena]: null;
  [RoutePath.ManageSessions]: {
    masterAddress: string;
  } | null;
  [RoutePath.RevokeSession]: {
    sessionAddr: string;
    masterAddress: string;
  };
  [RoutePath.RevokeAllSessions]: {
    masterAddress: string;
  };
  [RoutePath.RemoveAccount]: null;
  [RoutePath.ResetWallet]: {
    from: 'forgot-password';
  } | null;
  [RoutePath.SettingAutoLockTimer]: null;
  [RoutePath.SettingAgentConnection]: null;
  [RoutePath.SettingLabs]: null;

  [RoutePath.AiChat]: {
    showPrice?: boolean;
    deposit?: { chain: AiDepositChain; symbols: string[] };
  } | null;
  [RoutePath.AiHistory]: null;

  [RoutePath.WebNotFound]: null;
  [RoutePath.WebConnectLedger]: null;
  [RoutePath.WebConnectLedgerSelectAccount]: {
    accounts: string[];
  };

  [RoutePath.WebSelectHardWallet]: null;
  [RoutePath.WebAdvancedOption]: null;
  [RoutePath.WebCreatePassword]: null;
  [RoutePath.WebGoogleLogin]: {
    doneQuestionnaire: boolean;
    keySetType?: SocialKeySetType;
  } | null;
  [RoutePath.WebEmailLogin]: {
    doneQuestionnaire: boolean;
    keySetType?: SocialKeySetType;
    email?: string;
  } | null;
  [RoutePath.WebXLogin]: {
    doneQuestionnaire: boolean;
    keySetType?: SocialKeySetType;
  } | null;
  [RoutePath.WebSetupAirgap]: null;
  [RoutePath.WebSetupMultisig]: null;
  [RoutePath.WebWalletCreate]: {
    doneQuestionnaire: boolean;
  } | null;
  [RoutePath.WebAccountAdd]: {
    doneQuestionnaire: boolean;
  } | null;
  [RoutePath.WebAccountImport]: {
    doneQuestionnaire: boolean;
  } | null;
  [RoutePath.WebSessionAdd]: {
    doneQuestionnaire: boolean;
  } | null;
  [RoutePath.WebAdvancedSetup]: null;
  [RoutePath.WebWalletImport]: {
    doneQuestionnaire: boolean;
  } | null;
  [RoutePath.WebWalletExport]: {
    doneQuestionnaire: boolean;
  } | null;
  [RoutePath.WebWalletAllSet]: null;
  [RoutePath.WebAccountAddedComplete]: null;
  [RoutePath.WebQuestionnaire]: {
    callbackPath:
      | RoutePath.WebWalletCreate
      | RoutePath.WebGoogleLogin
      | RoutePath.WebEmailLogin
      | RoutePath.WebXLogin
      | RoutePath.WebAccountAdd
      | RoutePath.WebWalletExport
      | RoutePath.WebWalletImport
      | RoutePath.WebAccountImport
      | RoutePath.WebSessionAdd;
    // Screen state that has to survive the questionnaire round trip and be
    // handed back to the callback screen.
    callbackState?: {
      keySetType?: SocialKeySetType;
      email?: string;
    };
  };
};
