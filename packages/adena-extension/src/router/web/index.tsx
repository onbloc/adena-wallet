import { closeCurrentSurface } from '@common/utils/browser-utils';
import { getRegisterInitialRoute } from '@common/utils/register-url';
import useAppNavigate from '@hooks/use-app-navigate';
import { useWallet } from '@hooks/use-wallet';
import NotFoundScreen from '@pages/web/404';
import AccountAddScreen from '@pages/web/account-add-screen';
import AccountAddedCompleteScreen from '@pages/web/account-added-complete-screen';
import AccountImportScreen from '@pages/web/account-import-screen';
import AdvancedOptionScreen from '@pages/web/advanced-option-screen';
import AdvancedSetupScreen from '@pages/web/advanced-setup-screen';
import AgentSetupScreen from '@pages/web/agent-setup-screen';
import { ConnectLedgerScreen, ConnectLedgerSelectAccount } from '@pages/web/connect-ledger';
import CreatePasswordScreen from '@pages/web/create-password-screen';
import EmailLoginScreen from '@pages/web/email-login-screen';
import GoogleLoginScreen from '@pages/web/google-login-screen';
import LandingScreen from '@pages/web/landing-screen';
import QuestionnaireScreen from '@pages/web/questionnaire-screen';
import SelectHardWalletScreen from '@pages/web/select-hard-wallet-screen';
import SessionAddScreen from '@pages/web/session-add-screen';
import SetupAirgapScreen from '@pages/web/setup-airgap-screen';
import SetupMultisigScreen from '@pages/web/setup-multisig-screen';
import WalletAllSetScreen from '@pages/web/wallet-all-set-screen';
import WalletCreateScreen from '@pages/web/wallet-create-screen';
import WalletExportScreen from '@pages/web/wallet-export-screen';
import WalletImportScreen from '@pages/web/wallet-import-screen';
import XLoginScreen from '@pages/web/x-login-screen';
import { AGENT_SETUP_PATH, RoutePath } from '@types';
import type { JSX } from 'react';
import { useEffect } from 'react';
import { Route, Routes } from 'react-router';

import Header from './Header';

export const WebRouter = (): JSX.Element => {
  const pathname = window?.location?.pathname || '';
  const isRegister = pathname.startsWith('/register.html');
  const isExport = pathname.startsWith('/security.html');
  // The setup page needs no unlocked wallet; a restart during setup locks it.
  const isAgentSetup = pathname.startsWith(`/${AGENT_SETUP_PATH}`);
  const { navigate } = useAppNavigate();
  const { existWallet, lockedWallet } = useWallet();

  useEffect(() => {
    if (existWallet && lockedWallet && !isAgentSetup) {
      closeCurrentSurface();
    }
  }, [existWallet, lockedWallet, isAgentSetup]);

  useEffect(() => {
    const initialRoute = isRegister ? getRegisterInitialRoute(window.location.search) : null;
    const preventGoBack = (): void => {
      history.pushState(null, '', location.href);
      navigate(RoutePath.Home);
    };
    history.pushState(null, '', location.href);
    if (initialRoute === RoutePath.WebAccountAdd) {
      navigate(RoutePath.WebAccountAdd);
    }
    else {
      navigate(RoutePath.Home);
    }
    window.addEventListener('popstate', preventGoBack);
    return () => window.removeEventListener('popstate', preventGoBack);
  }, []);

  if (isRegister) {
    return (
      <>
        <Header />
        <Routes>
          <Route path={RoutePath.Home} element={<LandingScreen />} />
          <Route path={RoutePath.WebSelectHardWallet} element={<SelectHardWalletScreen />} />
          <Route path={RoutePath.WebConnectLedger} element={<ConnectLedgerScreen />} />
          <Route
            path={RoutePath.WebConnectLedgerSelectAccount}
            element={<ConnectLedgerSelectAccount />}
          />
          <Route path={RoutePath.WebAdvancedOption} element={<AdvancedOptionScreen />} />
          <Route path={RoutePath.WebAdvancedSetup} element={<AdvancedSetupScreen />} />
          <Route path={RoutePath.WebCreatePassword} element={<CreatePasswordScreen />} />
          <Route path={RoutePath.WebGoogleLogin} element={<GoogleLoginScreen />} />
          <Route path={RoutePath.WebEmailLogin} element={<EmailLoginScreen />} />
          <Route path={RoutePath.WebXLogin} element={<XLoginScreen />} />
          <Route path={RoutePath.WebSetupAirgap} element={<SetupAirgapScreen />} />
          <Route path={RoutePath.WebSetupMultisig} element={<SetupMultisigScreen />} />
          <Route path={RoutePath.WebWalletCreate} element={<WalletCreateScreen />} />
          <Route path={RoutePath.WebAccountAdd} element={<AccountAddScreen />} />
          <Route path={RoutePath.WebAccountImport} element={<AccountImportScreen />} />
          <Route path={RoutePath.WebSessionAdd} element={<SessionAddScreen />} />
          <Route path={RoutePath.WebWalletImport} element={<WalletImportScreen />} />
          <Route path={RoutePath.WebWalletAllSet} element={<WalletAllSetScreen />} />
          <Route
            path={RoutePath.WebAccountAddedComplete}
            element={<AccountAddedCompleteScreen />}
          />
          <Route path={RoutePath.WebQuestionnaire} element={<QuestionnaireScreen />} />
          <Route path='*' element={<NotFoundScreen />} />
        </Routes>
      </>
    );
  }

  if (isAgentSetup) {
    return (
      <>
        <Header />
        <Routes>
          <Route path='*' element={<AgentSetupScreen />} />
        </Routes>
      </>
    );
  }

  if (isExport) {
    return (
      <>
        <Header />
        <Routes>
          <Route path={RoutePath.Home} element={<WalletExportScreen />} />
          <Route path={RoutePath.WebWalletExport} element={<WalletExportScreen />} />
          <Route path={RoutePath.WebQuestionnaire} element={<QuestionnaireScreen />} />
          <Route path='*' element={<NotFoundScreen />} />
        </Routes>
      </>
    );
  }

  return (
    <>
      <Header />
      <Route path='*' element={<NotFoundScreen />} />
    </>
  );
};
