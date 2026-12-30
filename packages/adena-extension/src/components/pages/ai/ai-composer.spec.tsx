import theme from '@styles/theme';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import { AiComposer } from './ai-composer';

describe('AiComposer', () => {
  it.each([true, false])('leaves what is typed out of the spell check of the browser, compact: %s', (compact) => {
    render(
      <ThemeProvider theme={theme}>
        <AiComposer value='' placeholder='Ask' compact={compact} onChange={vi.fn()} onSend={vi.fn()} />
      </ThemeProvider>,
    );
    expect(screen.getByRole('textbox')).toHaveAttribute('spellcheck', 'false');
  });
});
