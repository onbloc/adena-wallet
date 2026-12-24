import theme from '@styles/theme';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import { AiMarkdown } from './ai-markdown';

const renderText = (text: string, maskNumbers = false): HTMLElement =>
  render(
    <ThemeProvider theme={theme}><AiMarkdown text={text} maskNumbers={maskNumbers} /></ThemeProvider>,
  ).container;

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

  it.each([
    ['Korean', '지금 **0.03 USD(메인넷)**입니다', '0.03 USD(메인넷)'],
    ['Japanese', 'これは**重要（じゅうよう）**です', '重要（じゅうよう）'],
    ['Chinese', '价格是**0.03美元（主网）**左右', '0.03美元（主网）'],
  ])('shows bold text that ends in punctuation before a %s word', (_name, text, bold) => {
    const container = renderText(text);
    expect(container.querySelector('strong')?.textContent).toBe(bold);
    expect(container.textContent).not.toContain('**');
  });

  it('leaves the stars of code and links as they are', () => {
    const container = renderText('`**가(1)**나` [가**나](https://gno.land/**a**)\n\n```\n**(2)**다\n```');
    expect(container.querySelector('strong')).toBeNull();
    expect(container.querySelector('code')).toHaveTextContent('**가(1)**나');
    expect(container.querySelector('pre')).toHaveTextContent('**(2)**다');
    expect(screen.getByRole('link')).toHaveAttribute('href', 'https://gno.land/**a**');
  });

  describe('while the answer is written', () => {
    const bars = (container: HTMLElement): number => container.querySelectorAll('.ai-masked-number').length;

    it.each([
      ['GNOT is $0.0337, +0.72% in 24h', 'GNOT is ,  in 24h', 2],
      ['You hold 412.52334 GNOT, worth $13.90.', 'You hold  GNOT, worth .', 2],
      ['**1,000.5** GNS and `2 GNOT` over 7d', ' GNS and  GNOT over 7d', 2],
      ['-6.75% then 10-20, 5GNOT, 1000000ugnot, 1.5x', ' then -, GNOT, ugnot, x', 6],
      ['지금 0.03달러이고 3개입니다', '지금 달러이고 개입니다', 2],
    ])('draws the numbers of %j as bars', (text, shown, count) => {
      const container = renderText(text, true);
      expect(container.textContent).toBe(shown);
      expect(bars(container)).toBe(count);
    });

    it('keeps addresses, paths, names with digits and spans of time', () => {
      const text = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5 gno.land/r/demo/foo20 GRC20 v1.2 24h 30d 1st';
      const container = renderText(text, true);
      expect(container.textContent).toBe(text);
      expect(bars(container)).toBe(0);
    });

    it('shows the numbers once it is done', () => {
      expect(renderText('worth $13.90').textContent).toBe('worth $13.90');
    });
  });
});
