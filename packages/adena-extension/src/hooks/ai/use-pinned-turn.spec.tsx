import '@testing-library/jest-dom/vitest';

import { AiThread } from '@components/pages/ai/ai-thread';
import theme from '@styles/theme';
import { act, render, screen } from '@testing-library/react';
import React from 'react';
import { ThemeProvider } from 'styled-components';

const HEIGHT = 356;
const BUTTON = 'Scroll to the end';

describe('the button to the end of a chat', () => {
  let grown: () => void;
  const observed: Element[] = [];

  beforeEach(() => {
    observed.length = 0;
    vi.stubGlobal('ResizeObserver', class {
      public constructor(callback: () => void) {
        grown = callback;
      }

      public observe = (element: Element): void => {
        observed.push(element);
      };

      public disconnect = (): void => undefined;
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** A chat whose content ends this far below the screen. */
  const open = (): ((below: number) => void) => {
    render(
      <ThemeProvider theme={theme}>
        <AiThread networkName='Mainnet' header={null} footer={null} turns={[<p key='1'>Card</p>]} />
      </ThemeProvider>,
    );
    const turn = screen.getByText('Card').parentElement as HTMLElement;
    const body = turn.parentElement as HTMLElement;
    expect(observed).toContain(turn);
    return (below) => {
      Object.defineProperty(body, 'clientHeight', { configurable: true, value: HEIGHT });
      Object.defineProperty(body, 'scrollHeight', { configurable: true, value: HEIGHT + below });
      Object.defineProperty(body, 'scrollTop', { configurable: true, value: 0, writable: true });
      // Only the card changed, so nothing renders the chat again.
      act(() => grown());
    };
  };

  it('stays away while only the note under the buttons is cut off', () => {
    const grow = open();
    grow(32);
    expect(screen.queryByRole('button', { name: BUTTON })).toBeNull();
  });

  it('shows when a card grows past the screen on its own, as an opened review does', () => {
    const grow = open();
    grow(32);
    grow(64);
    expect(screen.getByRole('button', { name: BUTTON })).toBeInTheDocument();
  });
});
