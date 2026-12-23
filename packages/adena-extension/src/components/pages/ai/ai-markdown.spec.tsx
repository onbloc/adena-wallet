import theme from '@styles/theme';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import { AiMarkdown } from './ai-markdown';

const renderText = (text: string): HTMLElement =>
  render(<ThemeProvider theme={theme}><AiMarkdown text={text} /></ThemeProvider>).container;

describe('AiMarkdown', () => {
  it('formats text and tables', () => {
    const container = renderText('**1 GNOT**\n\n| a | b |\n| - | - |\n| 1 | 2 |');
    expect(container.querySelector('strong')).toHaveTextContent('1 GNOT');
    expect(container.querySelectorAll('td')).toHaveLength(2);
  });

  it('renders neither HTML nor images', () => {
    const container = renderText('<img src="https://x.example/a.png"><script>1</script> ![x](https://x.example/b.png) ok');
    expect(container.querySelector('img, script, iframe')).toBeNull();
    expect(container.innerHTML).not.toContain('x.example');
  });

  it('links to web pages only, without passing on the wallet window', () => {
    renderText('[web](https://gno.land) [js](javascript:alert(1)) [ext](chrome-extension://adena/popup.html) [rel](/popup.html)');
    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(screen.getByRole('link')).toHaveAttribute('href', 'https://gno.land');
    expect(screen.getByRole('link')).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('names the site a link really opens', () => {
    renderText('[https://gnoswap.io](https://evil.example/a) https://gno.land/r/x');
    const [disguised, plain] = screen.getAllByRole('link');
    expect(disguised).toHaveTextContent('https://gnoswap.io (evil.example)');
    expect(plain).toHaveTextContent('https://gno.land/r/x');
    expect(plain.textContent).not.toContain('(');
  });
});
