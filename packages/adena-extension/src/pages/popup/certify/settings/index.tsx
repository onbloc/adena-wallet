import { FullButtonRightIcon, Icon, Text } from '@components/atoms';
import { IconName } from '@components/atoms/icon';
import Toggle from '@components/atoms/toggle';
import { BottomFixedButton } from '@components/molecules';
import { useAi } from '@hooks/ai/use-ai';
import useAppNavigate from '@hooks/use-app-navigate';
import { useAdenaContext, useWalletContext } from '@hooks/use-context';
import { useLoadAccounts } from '@hooks/use-load-accounts';
import { useSidePanelMode } from '@hooks/use-side-panel-mode';
import { CommandMessage } from '@inject/message/command-message';
import mixins from '@styles/mixins';
import { fonts, getTheme } from '@styles/theme';
import { RoutePath } from '@types';
import type { JSX } from 'react';
import React, { useCallback } from 'react';
import styled from 'styled-components';

const menuMakerInfo: {
  title: string;
  leftIcon: IconName;
  navigatePath:
    | RoutePath.SettingAgentConnection
    | RoutePath.ConnectedApps
    | RoutePath.AddressBook
    | RoutePath.ChangeNetwork
    | RoutePath.SecurityPrivacy
    | RoutePath.SettingLabs
    | RoutePath.AboutAdena;
}[] = [
  {
    title: 'AI Agent Connection',
    leftIcon: 'iconAiAgent',
    navigatePath: RoutePath.SettingAgentConnection,
  },
  {
    title: 'Connected Apps',
    leftIcon: 'iconGlobe',
    navigatePath: RoutePath.ConnectedApps,
  },
  {
    title: 'Change Network',
    leftIcon: 'iconMapRoute',
    navigatePath: RoutePath.ChangeNetwork,
  },
  {
    title: 'Address Book',
    leftIcon: 'iconBook',
    navigatePath: RoutePath.AddressBook,
  },
  {
    title: 'Security & Privacy',
    leftIcon: 'iconSecurity',
    navigatePath: RoutePath.SecurityPrivacy,
  },
  {
    title: 'Labs',
    leftIcon: 'iconLabs',
    navigatePath: RoutePath.SettingLabs,
  },
  {
    title: 'About Adena',
    leftIcon: 'iconAdenaMark',
    navigatePath: RoutePath.AboutAdena,
  },
];

export const Settings = (): JSX.Element => {
  const { navigate, goBack } = useAppNavigate();
  const { walletService } = useAdenaContext();
  const { clearWallet } = useWalletContext();
  const { loadAccounts } = useLoadAccounts();
  const sidePanelMode = useSidePanelMode();
  const { available: aiAvailable } = useAi();
  // The AI beta is the only experiment so far, so Labs is empty without it.
  const menus = menuMakerInfo.filter(
    ({ navigatePath }) => navigatePath !== RoutePath.SettingLabs || aiAvailable,
  );

  const onClickLockWallet = useCallback(async () => {
    await walletService.lockWallet();
    await clearWallet();
    try {
      await chrome.runtime.sendMessage(CommandMessage.command('clearPopup'));
    }
    catch (error) {
      console.warn(error);
    }
    await loadAccounts();
    navigate(RoutePath.Login, { replace: true });
  }, [walletService, clearWallet, loadAccounts, navigate]);

  return (
    <Wrapper>
      <div className='title-wrapper'>
        <span className='title'>Settings</span>
      </div>
      {sidePanelMode.supported && (
        <>
          <ToggleItem
            role='switch'
            aria-checked={sidePanelMode.enabled}
            onClick={(): void => sidePanelMode.toggle(!sidePanelMode.enabled)}
          >
            <div className='left-group'>
              <Icon name='iconSidePanel' className='icon-left' />
              <Text type='body1Bold' color='inherit'>
                Side Panel Mode
              </Text>
            </div>
            <div className='toggle'>
              <Toggle activated={sidePanelMode.enabled} onToggle={(): void => undefined} />
            </div>
          </ToggleItem>
        </>
      )}
      <FullButtonRightIcon
        title='Lock Wallet'
        leftIcon='iconLock'
        icon='NONE'
        onClick={onClickLockWallet}
      />
      <Divider />
      {menus.map((v, i) => (
        <FullButtonRightIcon
          key={i}
          title={v.title}
          leftIcon={v.leftIcon}
          onClick={(): void => navigate(v.navigatePath)}
        />
      ))}
      <BottomFixedButton text='Close' onClick={goBack} />
    </Wrapper>
  );
};

const Wrapper = styled.main`
  ${mixins.flex({ justify: 'flex-start' })};
  width: 100%;
  height: 100%;
  padding-top: 24px;
  padding-bottom: 116px;
  overflow-y: auto;

  .title-wrapper {
    width: 100%;
    margin-bottom: 12px;

    .title {
      ${fonts.header4};
    }
  }
`;

const ToggleItem = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'space-between' })};
  flex-shrink: 0;
  width: 100%;
  height: 54px;
  /* Same spacing as between the setting buttons below. */
  margin-bottom: 12px;
  padding: 0px 20px;
  border-radius: 18px;
  background-color: ${getTheme('neutral', '_7')};
  color: ${getTheme('neutral', '_1')};
  cursor: pointer;
  transition: all 0.3s ease;

  &:hover {
    background-color: ${getTheme('neutral', 'b')};
  }

  .left-group {
    ${mixins.flex({ direction: 'row', align: 'center' })};
    gap: 8px;
  }

  .icon-left * {
    stroke: ${getTheme('neutral', 'a')};
  }

  /* The whole row toggles; keep the switch from handling the click twice. */
  .toggle {
    pointer-events: none;
  }
`;

const Divider = styled.div`
  width: 100%;
  height: 1px;
  background-color: ${getTheme('neutral', 'b')};
  margin: 12px 0;
`;
