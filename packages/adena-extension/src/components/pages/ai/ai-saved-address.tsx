import { displayName, SavedAddress } from '@common/ai/saved-addresses';
import { getTheme } from '@styles/theme';
import React, { createContext, ReactElement, useContext } from 'react';
import styled from 'styled-components';

/** The names of this device, for the cards of a chat. */
export const AiSavedAddressContext = createContext<readonly SavedAddress[]>([]);

const SOURCES: Record<SavedAddress['source'], string> = { address_book: 'Address Book', account: 'My account' };

export const AiSavedName = ({ saved: { name, source } }: { saved: SavedAddress }): ReactElement => (
  <NameTag>
    <small>{SOURCES[source]}</small>
    <bdi>{displayName(name)}</bdi>
  </NameTag>
);

/** The name this device has for exactly this address; the AI has no part in it. */
export const AiNameOfAddress = ({ address }: { address: string }): ReactElement | null => {
  const saved = useContext(AiSavedAddressContext).find(entry => entry.address === address);
  return saved ? <AiSavedName saved={saved} /> : null;
};

const NameTag = styled.span`
  display: inline-flex;
  min-width: 0;
  align-items: baseline;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  line-height: 18px;
  overflow-wrap: anywhere;
  color: ${getTheme('neutral', '_1')};

  small {
    flex-shrink: 0;
    font-size: 11px;
    font-weight: 400;
    color: ${getTheme('neutral', '_3')};
  }
`;
