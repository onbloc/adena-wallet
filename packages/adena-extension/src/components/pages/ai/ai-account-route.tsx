import { AiAccount } from '@common/provider/ai/ai-context';
import { useAi } from '@hooks/ai/use-ai';
import { RoutePath } from '@types';
import React, { ReactElement, ReactNode, useState } from 'react';
import { Navigate } from 'react-router';

/**
 * Renders an AI screen for the account it was opened with. Its chats belong to
 * that account and network, so any change leads back home.
 */
export const AiAccountRoute = ({
  children,
}: {
  children: (account: AiAccount) => ReactNode;
}): ReactElement => {
  const { loaded, active, account } = useAi();
  const [openedKey, setOpenedKey] = useState(account?.key);
  // A screen opened as a page of its own shows before the account is known.
  if (openedKey === undefined && account) setOpenedKey(account.key);
  if (!loaded) return <main />;
  if (!active || !account || (openedKey !== undefined && account.key !== openedKey)) {
    return <Navigate replace to={RoutePath.Wallet} />;
  }
  return <React.Fragment key={account.key}>{children(account)}</React.Fragment>;
};
