import { suggestAddresses } from '@common/ai/saved-addresses';
import React, { ReactElement, useContext, useState } from 'react';

import { AiButton } from '../ai-button';
import { AiSavedAddressContext, AiSavedName } from '../ai-saved-address';
import { CardOptionText, CardPath, SelectableOption } from './card-parts';

const MAX_FIRST = 4;

/**
 * Saved addresses the user can choose from. They stay on this device: only the
 * address of the chosen one goes into the answer.
 */
export const AddressOptions = ({ request, value, onChoose }: {
  request: string;
  value: string;
  onChoose: (address: string) => void;
}): ReactElement | null => {
  const saved = useContext(AiSavedAddressContext);
  const [showAll, setShowAll] = useState(false);
  const { likely, others } = suggestAddresses(request, saved);
  const all = [...likely, ...others];
  if (all.length === 0) return null;
  // Similar names are never cut, or one of two equal ones could look like the only one.
  const shown = showAll ? all : all.slice(0, Math.max(likely.length, MAX_FIRST));
  return (
    <>
      <span>{likely.length > 0 ? 'Did you mean one of these?' : 'Your saved addresses'}</span>
      {shown.map(entry => (
        <SelectableOption
          key={`${entry.source}|${entry.name}|${entry.address}`}
          aria-pressed={value.trim() === entry.address}
          onClick={(): void => onChoose(entry.address)}
        >
          <CardOptionText>
            <AiSavedName saved={entry} />
            <CardPath>{entry.address}</CardPath>
          </CardOptionText>
        </SelectableOption>
      ))}
      {shown.length < all.length && (
        <AiButton $height={34} onClick={(): void => setShowAll(true)}>
          {`Show all ${all.length} saved addresses`}
        </AiButton>
      )}
    </>
  );
};
