import { AiProvider } from '@common/provider/ai/ai-provider';
import { AiChat } from '@pages/popup/ai/chat';
import { AiHistory } from '@pages/popup/ai/history';
import { WalletHome } from '@pages/popup/ai/wallet-home';
import { AboutAdena } from '@pages/popup/certify/about-adena';
import AddAddress from '@pages/popup/certify/add-address';
import AddressBook from '@pages/popup/certify/address-book';
import { AgentConnection } from '@pages/popup/certify/agent-connection';
import { AutoLockTimer } from '@pages/popup/certify/auto-lock-timer';
import ChangeNetwork from '@pages/popup/certify/change-network';
import { ChangePassword } from '@pages/popup/certify/change-password';
import { ConnectedApps } from '@pages/popup/certify/connected-apps';
import { CreatePassword } from '@pages/popup/certify/create-password';
import { EnterSeedPhrase } from '@pages/popup/certify/enter-seed';
import { ForgotPassword } from '@pages/popup/certify/forgot-password';
import { Labs } from '@pages/popup/certify/labs';
import { LaunchAdena } from '@pages/popup/certify/launch-adena';
import { Login } from '@pages/popup/certify/login';
import { RemoveAccount } from '@pages/popup/certify/remove-account';
import { ResetWallet } from '@pages/popup/certify/reset-wallet';
import { SecurityPrivacy } from '@pages/popup/certify/security-privacy';
import { Settings } from '@pages/popup/certify/settings';
import AccountDetailsPage from '@pages/popup/wallet/account-details';
import AccountInitializationPage from '@pages/popup/wallet/account-initialization';
import Accounts from '@pages/popup/wallet/accounts';
import AddCustomNetworkPage from '@pages/popup/wallet/add-custom-network';
import ApproveAddingNetworkPage from '@pages/popup/wallet/approve-adding-network';
import ApproveChangingNetworkPage from '@pages/popup/wallet/approve-changing-network';
import ApproveEstablish from '@pages/popup/wallet/approve-establish';
import ApproveEstablishCosmos from '@pages/popup/wallet/approve-establish-cosmos';
import ApproveGetCosmosKey from '@pages/popup/wallet/approve-get-cosmos-key';
import { ApproveLogin } from '@pages/popup/wallet/approve-login';
import ApproveSign from '@pages/popup/wallet/approve-sign';
import ApproveSignArbitrary from '@pages/popup/wallet/approve-sign-arbitrary';
import ApproveSignArbitraryLedgerLoading from '@pages/popup/wallet/approve-sign-arbitrary-ledger-loading';
import ApproveSignCosmos from '@pages/popup/wallet/approve-sign-cosmos';
import ApproveSignCosmosLedgerLoading from '@pages/popup/wallet/approve-sign-cosmos-ledger-loading';
import ApproveSignFailedScreen from '@pages/popup/wallet/approve-sign-failed-screen';
import ApproveSignLedgerLoading from '@pages/popup/wallet/approve-sign-ledger-loading';
import ApproveSignTransaction from '@pages/popup/wallet/approve-sign-transaction';
import ApproveSignTransactionLedgerLoading from '@pages/popup/wallet/approve-sign-transaction-ledger-loading';
import ApproveTransactionLedgerLoading from '@pages/popup/wallet/approve-transaction-ledger-loading';
import ApproveTransactionMain from '@pages/popup/wallet/approve-transaction-main';
import ApproveTransactionResult from '@pages/popup/wallet/approve-transaction-result';
import BroadcastMultisigTransactionContainer from '@pages/popup/wallet/broadcast-multisig-transaction';
import BroadcastMultisigTransactionScreen from '@pages/popup/wallet/broadcast-multisig-transaction-screen';
import BroadcastTransactionScreen from '@pages/popup/wallet/broadcast-transaction-screen';
import CreateMultisigAccountContainer from '@pages/popup/wallet/create-multisig-account';
import CreateMultisigTransactionContainer from '@pages/popup/wallet/create-multisig-transaction';
import { Deposit } from '@pages/popup/wallet/deposit';
import EditCustomNetworkPage from '@pages/popup/wallet/edit-custom-network';
import { Explore } from '@pages/popup/wallet/explore';
import History from '@pages/popup/wallet/history';
import ManageNFT from '@pages/popup/wallet/manage-nft';
import ManageSessions from '@pages/popup/wallet/manage-sessions';
import ManageToken from '@pages/popup/wallet/manage-token';
import ManageTokenAdded from '@pages/popup/wallet/manage-token-added';
import { Nft } from '@pages/popup/wallet/nft';
import { NftCollection } from '@pages/popup/wallet/nft/collection';
import { NftCollectionAsset } from '@pages/popup/wallet/nft/collection-asset';
import NFTTransferInput from '@pages/popup/wallet/nft-transfer-input';
import NFTTransferSummary from '@pages/popup/wallet/nft-transfer-summary';
import RevokeAllSessions from '@pages/popup/wallet/revoke-all-sessions';
import RevokeSession from '@pages/popup/wallet/revoke-session';
import { WalletSearch } from '@pages/popup/wallet/search';
import SignMultisigTransactionContainer from '@pages/popup/wallet/sign-multisig-transaction';
import SignMultisigTransactionScreen from '@pages/popup/wallet/sign-multisig-transaction-screen';
import { Staking } from '@pages/popup/wallet/staking';
import { TokenDetails } from '@pages/popup/wallet/token-details';
import { TransactionDetail } from '@pages/popup/wallet/transaction-detail';
import TransferInput from '@pages/popup/wallet/transfer-input';
import TransferLedgerCosmosLoading from '@pages/popup/wallet/transfer-ledger-cosmos-loading';
import TransferLedgerLoading from '@pages/popup/wallet/transfer-ledger-loading';
import TransferLedgerReject from '@pages/popup/wallet/transfer-ledger-reject';
import TransferSummary from '@pages/popup/wallet/transfer-summary';
import type { JSX } from 'react';
import { Navigate, Route, Routes } from 'react-router';

import { RoutePath } from '../../types/router';
import { Header } from './header';
import { Navigation } from './navigation';
import ToastContainer from './toast-container';

interface PopupRouterProps {
  /** Remounts the routes when it changes; see getApprovalRoutesKey. */
  routesKey?: string;
}

export const PopupRouter = ({ routesKey }: PopupRouterProps): JSX.Element => {
  return (
    <AiProvider>
      <Header />
      <Routes key={routesKey}>
        <Route path={RoutePath.Home} element={<Navigate replace to={RoutePath.Wallet} />} />
        <Route path={RoutePath.Wallet} element={<WalletHome />} />
        <Route path={RoutePath.EnterSeedPhrase} element={<EnterSeedPhrase />} />
        <Route path={RoutePath.Login} element={<Login />} />
        <Route path={RoutePath.ForgotPassword} element={<ForgotPassword />} />
        <Route path={RoutePath.CreatePassword} element={<CreatePassword />} />
        <Route path={RoutePath.LaunchAdena} element={<LaunchAdena />} />

        <Route path={RoutePath.Nft} element={<Nft />} />
        <Route path={RoutePath.NftCollection} element={<NftCollection />} />
        <Route path={RoutePath.NftCollectionAsset} element={<NftCollectionAsset />} />
        <Route path={RoutePath.Staking} element={<Staking />} />
        <Route path={RoutePath.Explore} element={<Explore />} />
        <Route path={RoutePath.History} element={<History />} />
        <Route path={RoutePath.TransactionDetail} element={<TransactionDetail />} />
        <Route path={RoutePath.ManageToken} element={<ManageToken />} />
        <Route path={RoutePath.ManageNft} element={<ManageNFT />} />
        <Route path={RoutePath.ManageTokenAdded} element={<ManageTokenAdded />} />
        <Route path={RoutePath.Setting} element={<Settings />} />
        <Route path={RoutePath.SettingChangePassword} element={<ChangePassword />} />
        <Route
          path={RoutePath.WalletAccountInitialization}
          element={<AccountInitializationPage />}
        />
        <Route path={RoutePath.WalletSearch} element={<WalletSearch />} />
        <Route path={RoutePath.TransferInput} element={<TransferInput />} />
        <Route path={RoutePath.TransferSummary} element={<TransferSummary />} />
        <Route path={RoutePath.NftTransferSummary} element={<NFTTransferSummary />} />
        <Route path={RoutePath.NftTransferInput} element={<NFTTransferInput />} />
        <Route path={RoutePath.TransferLedgerLoading} element={<TransferLedgerLoading />} />
        <Route
          path={RoutePath.TransferLedgerCosmosLoading}
          element={<TransferLedgerCosmosLoading />}
        />
        <Route path={RoutePath.TransferLedgerReject} element={<TransferLedgerReject />} />
        <Route path={RoutePath.BroadcastTransaction} element={<BroadcastTransactionScreen />} />
        <Route
          path={RoutePath.BroadcastMultisigTransactionScreen}
          element={<BroadcastMultisigTransactionScreen />}
        />
        <Route
          path={RoutePath.SignMultisigTransactionScreen}
          element={<SignMultisigTransactionScreen />}
        />
        <Route path={RoutePath.Deposit} element={<Deposit />} />
        <Route path={RoutePath.TokenDetails} element={<TokenDetails />} />
        <Route path={RoutePath.ApproveTransaction} element={<ApproveTransactionMain />} />
        <Route
          path={RoutePath.ApproveTransactionLoading}
          element={<ApproveTransactionLedgerLoading />}
        />
        <Route path={RoutePath.ApproveTransactionResult} element={<ApproveTransactionResult />} />
        <Route path={RoutePath.ApproveSign} element={<ApproveSign />} />
        <Route path={RoutePath.ApproveSignLoading} element={<ApproveSignLedgerLoading />} />
        <Route path={RoutePath.ApproveSignTransaction} element={<ApproveSignTransaction />} />
        <Route
          path={RoutePath.ApproveSignTransactionLoading}
          element={<ApproveSignTransactionLedgerLoading />}
        />
        <Route path={RoutePath.ApproveSignFailed} element={<ApproveSignFailedScreen />} />
        <Route
          path={RoutePath.CreateMultisigAccount}
          element={<CreateMultisigAccountContainer />}
        />
        <Route
          path={RoutePath.CreateMultisigTransaction}
          element={<CreateMultisigTransactionContainer />}
        />
        <Route
          path={RoutePath.SignMultisigDocument}
          element={<SignMultisigTransactionContainer />}
        />
        <Route
          path={RoutePath.BroadcastMultisigTransaction}
          element={<BroadcastMultisigTransactionContainer />}
        />
        <Route path={RoutePath.ApproveLogin} element={<ApproveLogin />} />
        <Route path={RoutePath.ApproveEstablish} element={<ApproveEstablish />} />
        <Route path={RoutePath.ApproveEstablishCosmos} element={<ApproveEstablishCosmos />} />
        <Route path={RoutePath.ApproveSignArbitrary} element={<ApproveSignArbitrary />} />
        <Route
          path={RoutePath.ApproveSignArbitraryLedgerLoading}
          element={<ApproveSignArbitraryLedgerLoading />}
        />
        <Route path={RoutePath.ApproveSignCosmos} element={<ApproveSignCosmos />} />
        <Route
          path={RoutePath.ApproveSignCosmosLedgerLoading}
          element={<ApproveSignCosmosLedgerLoading />}
        />
        <Route path={RoutePath.ApproveGetCosmosKey} element={<ApproveGetCosmosKey />} />
        <Route path={RoutePath.ApproveChangingNetwork} element={<ApproveChangingNetworkPage />} />
        <Route path={RoutePath.ApproveAddingNetwork} element={<ApproveAddingNetworkPage />} />
        <Route path={RoutePath.ConnectedApps} element={<ConnectedApps />} />
        <Route path={RoutePath.AddCustomNetwork} element={<AddCustomNetworkPage />} />
        <Route path={RoutePath.EditCustomNetwork} element={<EditCustomNetworkPage />} />
        <Route path={RoutePath.ChangeNetwork} element={<ChangeNetwork />} />
        <Route path={RoutePath.Accounts} element={<Accounts />} />
        <Route path={RoutePath.AccountDetails} element={<AccountDetailsPage />} />
        <Route path={RoutePath.AddressBook} element={<AddressBook />} />
        <Route path={RoutePath.AddAddress} element={<AddAddress />} />
        <Route path={RoutePath.SecurityPrivacy} element={<SecurityPrivacy />} />
        <Route path={RoutePath.SettingAutoLockTimer} element={<AutoLockTimer />} />
        <Route path={RoutePath.SettingAgentConnection} element={<AgentConnection />} />
        <Route path={RoutePath.SettingLabs} element={<Labs />} />
        <Route path={RoutePath.AiChat} element={<AiChat />} />
        <Route path={RoutePath.AiHistory} element={<AiHistory />} />
        <Route path={RoutePath.AboutAdena} element={<AboutAdena />} />
        <Route path={RoutePath.ManageSessions} element={<ManageSessions />} />
        <Route path={RoutePath.RevokeSession} element={<RevokeSession />} />
        <Route path={RoutePath.RevokeAllSessions} element={<RevokeAllSessions />} />
        <Route path={RoutePath.RemoveAccount} element={<RemoveAccount />} />
        <Route path={RoutePath.ResetWallet} element={<ResetWallet />} />
      </Routes>
      <Navigation />
      <ToastContainer />
    </AiProvider>
  );
};
