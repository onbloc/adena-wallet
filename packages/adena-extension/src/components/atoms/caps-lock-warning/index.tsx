import type { CSSProperties, JSX } from 'react';
import React, { useEffect, useState } from 'react';
import styled, { useTheme } from 'styled-components';

import { Text } from '../text';
import { WebText } from '../web-text';

const PopupWarning = styled(Text)`
  width: 100%;
  padding-left: 16px;
`;

const isPasswordInput = (target: EventTarget | null): boolean =>
  target instanceof HTMLInputElement && target.type === 'password';

/**
 * Tracks Caps Lock at the document level so any focused password input on the
 * screen is covered without wiring handlers into each input.
 */
export const CapsLockWarning = ({
  web = false,
  margin = '12px 0 0',
}: {
  web?: boolean;
  margin?: CSSProperties['margin'];
}): JSX.Element | null => {
  const theme = useTheme();
  const [active, setActive] = useState(false);

  useEffect(() => {
    const update = (event: KeyboardEvent | MouseEvent): void =>
      setActive(isPasswordInput(event.target) && event.getModifierState('CapsLock'));
    // Moving between password inputs keeps the warning.
    const reset = (event: FocusEvent): void => {
      if (!isPasswordInput(event.relatedTarget)) setActive(false);
    };
    const updateEvents = ['keydown', 'keyup', 'mousedown'] as const;
    updateEvents.forEach(type => document.addEventListener(type, update, true));
    document.addEventListener('focusout', reset, true);
    return (): void => {
      updateEvents.forEach(type => document.removeEventListener(type, update, true));
      document.removeEventListener('focusout', reset, true);
    };
  }, []);

  if (!active) return null;
  return web
    ? (
        <div role='status'>
          <WebText type='body5' color={theme.webWarning._100}>
            Caps Lock is on
          </WebText>
        </div>
      )
    : (
        <PopupWarning role='status' type='captionReg' color={theme.webWarning._100} margin={margin}>
          Caps Lock is on
        </PopupWarning>
      );
};
