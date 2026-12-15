import type { JSX } from 'react';
import React, { useEffect, useState } from 'react';
import styled, { useTheme } from 'styled-components';

import { Text } from '../text';
import { WebText } from '../web-text';

// Takes no layout space so elements below never move when it toggles.
const PopupWarning = styled(Text)`
  width: 100%;
  height: 0;
  padding-left: 16px;
  position: relative;
  top: 8px;
`;

const isPasswordInput = (target: EventTarget | null): boolean =>
  target instanceof HTMLInputElement && target.type === 'password';

/** Tracks Caps Lock for all password inputs and clears the warning on key events elsewhere. */
export const CapsLockWarning = ({ web = false }: { web?: boolean }): JSX.Element | null => {
  const theme = useTheme();
  const [active, setActive] = useState(false);

  useEffect(() => {
    const update = (event: KeyboardEvent | MouseEvent): void => {
      const passwordInput = isPasswordInput(event.target);
      // Keep other click targets in place through mouseup.
      if (!passwordInput && event.type === 'mousedown') return;
      setActive(passwordInput && event.getModifierState('CapsLock'));
    };
    const updateEvents = ['keydown', 'keyup', 'mousedown'] as const;
    updateEvents.forEach(type => document.addEventListener(type, update, true));
    return (): void => updateEvents.forEach(type => document.removeEventListener(type, update, true));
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
        <PopupWarning role='status' type='captionReg' color={theme.webWarning._100}>
          Caps Lock is on
        </PopupWarning>
      );
};
