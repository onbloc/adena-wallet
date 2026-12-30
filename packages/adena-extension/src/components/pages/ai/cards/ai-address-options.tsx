import { addressCandidates } from '@common/ai/address-candidates';
import { RecentRecipient } from '@common/ai/recent-recipients';
import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import dayjs from 'dayjs';
import React, { ReactElement, useContext, useRef, useState } from 'react';
import styled from 'styled-components';

import { AiButton } from '../ai-button';
import { AiIcon } from '../ai-icons';
import { AiSavedAddressContext, AiSavedName } from '../ai-saved-address';
import { CardOptionText, CardPath, SelectableOption } from './card-parts';

const MAX_FIRST = 4;

/** What only the wallet knows of who was paid before. */
export interface AddressWallet {
  recent: readonly RecentRecipient[];
  /** All of the history was read. */
  complete: boolean;
  /** The saved names are read, so a name they lack is one this device does not have. */
  savedRead: boolean;
}

const sentText = ({ count, lastAt }: RecentRecipient, complete: boolean): string => {
  const sent = `Sent ${count === 1 ? 'once' : `${count} times`}${complete ? '' : ' recently'}`;
  if (lastAt === null) return sent;
  const day = dayjs(lastAt);
  const date = day.format(day.isSame(dayjs(), 'year') ? 'MMM D' : 'MMM D, YYYY');
  return `${sent} · ${count === 1 ? '' : 'last on '}${date}`;
};

/**
 * Saved and recent addresses the user can choose from. They stay on this device: only
 * the address of the chosen one goes into the answer.
 */
export const AddressOptions = ({ request, value, wallet, missingName, sends, disabled, onChoose }: {
  request: string;
  value: string;
  wallet?: AddressWallet;
  /** A name the user wrote that nothing saved here has. */
  missingName?: string;
  /** Choosing one sends it at once. */
  sends?: boolean;
  disabled?: boolean;
  onChoose: (address: string) => void;
}): ReactElement | null => {
  const saved = useContext(AiSavedAddressContext);
  const [showAll, setShowAll] = useState(false);
  // The history can arrive while the user aims at a row, so rows stay where they were drawn
  // until the saved names change.
  const drawnRef = useRef<{ saved: typeof saved; order: string[] }>({ saved, order: [] });
  const order = drawnRef.current.saved === saved ? drawnRef.current.order : [];
  const { likely, others } = addressCandidates(request, saved, wallet?.recent ?? []);
  const rank = ({ address }: { address: string }): number => {
    const at = order.indexOf(address);
    return at < 0 ? order.length : at;
  };
  const all = [...likely, ...others].sort((a, b) => rank(a) - rank(b));
  drawnRef.current = { saved, order: [...new Set(all.map(({ address }) => address))] };
  if (all.length === 0) return null;
  // Similar names are never cut, or one of two equal ones could look like the only one.
  const shown = showAll ? all : all.filter((candidate, index) => index < MAX_FIRST || likely.includes(candidate));
  const hasUnsaved = all.some(candidate => !candidate.saved);
  const title = (): string => {
    if (likely.length > 0) return 'Did you mean one of these?';
    if (!hasUnsaved) return 'Your saved addresses';
    return all.every(candidate => !candidate.saved) ? 'Recent addresses' : 'Saved and recent addresses';
  };
  return (
    <>
      {missingName
        ? (
            <Notice>
              <strong>{`No one named ${missingName} here.`}</strong>
              Pick the closest match to continue.
            </Notice>
          )
        : <span>{title()}</span>}
      {shown.map(({ address, saved: entry, sent }) => (
        <Candidate
          key={`${entry?.source}|${entry?.name}|${address}`}
          aria-pressed={sends ? undefined : value.trim() === address}
          disabled={disabled}
          onClick={(): void => onChoose(address)}
        >
          <IconBox>
            <AiIcon name='send' size={14} />
          </IconBox>
          <CandidateText>
            {entry && <AiSavedName saved={entry} />}
            <CardPath>{address}</CardPath>
            {sent && <small>{sentText(sent, !!wallet?.complete)}</small>}
          </CandidateText>
          {sends && <AiIcon name='right' size={14} />}
        </Candidate>
      ))}
      {shown.length < all.length && (
        <AiButton $height={34} onClick={(): void => setShowAll(true)}>
          {`Show all ${all.length} ${hasUnsaved ? '' : 'saved '}addresses`}
        </AiButton>
      )}
    </>
  );
};

const Candidate = styled(SelectableOption)`
  justify-content: flex-start;
`;

const CandidateText = styled(CardOptionText)`
  flex: 1;
`;

const IconBox = styled.span`
  ${mixins.flex()};
  flex-shrink: 0;
  width: 26px;
  height: 26px;
  border-radius: 8px;
  background-color: ${getTheme('neutral', '_7')};

  svg {
    color: ${getTheme('neutral', '_3')};
  }
`;

const Notice = styled.p`
  ${mixins.flex({ align: 'stretch' })};
  gap: 2px;
  font-size: 13px;
  line-height: 19px;

  strong {
    font-size: 15px;
    font-weight: 600;
    line-height: 21px;
    color: ${getTheme('neutral', '_1')};
    overflow-wrap: anywhere;
  }
`;
