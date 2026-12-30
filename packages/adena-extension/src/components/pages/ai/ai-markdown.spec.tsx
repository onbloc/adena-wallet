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
      ['GNOT is $0.03', 'GNOT is '],
      ['You hold 412.52334 GNOT, worth $13.90.', 'You hold 412.52334 GNOT, worth .'],
      ['You hold 1,', 'You hold ,'],
      ['2 GNS and **1,000.5**', '2 GNS and '],
      ['- 5 GNOT\n- `2`', '5 GNOT'],
      ['지금 0.03달러이고 3', '지금 0.03달러이고 '],
    ])('draws only the number at the end of %j as a bar', (text, shown) => {
      const container = renderText(text, true);
      expect(container.textContent?.trim()).toBe(shown.trim());
      expect(bars(container)).toBe(1);
    });

    it('shows a number as soon as something follows it', () => {
      const text = 'GNOT is $0.0337, +0.72% in 24h';
      const container = renderText(text, true);
      expect(container.textContent).toBe(text);
      expect(bars(container)).toBe(0);
    });

    it.each([
      'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5', 'gno.land/r/demo/foo20', 'GRC20', 'v1.2', '24h',
    ])('keeps %s at the end', (text) => {
      const container = renderText(text, true);
      expect(container.textContent).toBe(text);
      expect(bars(container)).toBe(0);
    });

    it('shows the numbers once it is done', () => {
      expect(renderText('worth $13.90').textContent).toBe('worth $13.90');
    });
  });

  describe('the first sentence', () => {
    const LONG = 'The rest explains it in many more words, so that the whole line is far too long to be read as the answer itself.';
    const paragraphs = (container: HTMLElement): (string | null)[] =>
      Array.from(container.querySelectorAll('p'), ({ textContent }) => textContent);
    const size = (container: HTMLElement): string =>
      getComputedStyle(container.querySelector('p') as Element).fontSize;

    it.each([
      ['Your swap is done.', LONG],
      ['**1 GNOT를 GNS로 스왑했습니다.**', `자세한 내용은 다음과 같습니다. ${LONG}`],
      ['交换已完成。', LONG],
      ['It costs $0.0337 (approx. 45 KRW).', LONG],
      ['기준일은 2026. 12. 28.입니다.', LONG],
      ['“可以。”', LONG],
      ['完了しました！！', LONG],
      ['「送金しました。」と表示されます。', LONG],
      ['It ends at 5 p.m. UTC in the U.S. market.', LONG],
      ['See gno.land/r/demo/foo_bar.', LONG],
    ])('stands above the rest: %s', (first, rest) => {
      const container = renderText(`${first} ${rest}`);
      expect(paragraphs(container)).toEqual([first.replace(/\*/g, ''), rest]);
      expect(size(container)).toBe('15px');
    });

    it('keeps its size while the line grows', () => {
      const text = `Your swap is done. ${LONG}`;
      const sizes = new Set(Array.from(text, (_, index) => size(renderText(text.slice(0, index + 1), true))));
      expect([...sizes]).toEqual(['15px']);
    });

    it.each([
      ['code', '`foo_bar.` Done. It works', ['foo_bar. Done.', 'It works']],
      ['a link', '[Done.](https://gno.land) It works', ['Done. (gno.land)', 'It works']],
      ['bold text', 'Your **swap** is done. **It** works', ['Your swap is done.', 'It works']],
    ])('is cut beside %s', (_, text, expected) => {
      expect(paragraphs(renderText(text))).toEqual(expected);
    });

    it.each([
      ['indented code', '    Done. Balance', 'pre'],
      ['fenced code', '```\nDone. Balance\n```', 'pre'],
      ['a list', '- Done. Balance', 'li'],
      ['a heading', '# Done. Balance', 'h1'],
    ])('leaves %s as it is', (_, text, tag) => {
      const container = renderText(text);
      expect(container.querySelector(tag)?.textContent?.trim()).toBe('Done. Balance');
      expect(container.querySelector('p')).toBeNull();
    });

    it.each([
      ['a table without its second row', '| A. B | c |'],
      ['bold text that is still open', '**One. Two'],
      ['a link that is still open', '[One. Two](https://gno'],
    ])('is not cut out of %s', (_, text) => {
      expect(paragraphs(renderText(text, true))).toHaveLength(1);
    });

    it('stays cut when a bar follows in the text', () => {
      expect(paragraphs(renderText('Transfer complete. Details'))).toEqual(['Transfer complete.', 'Details']);
      expect(paragraphs(renderText('Transfer complete. Details | GnoScan')))
        .toEqual(['Transfer complete.', 'Details | GnoScan']);
    });

    it('does not turn what follows into a list', () => {
      expect(renderText('Yes. - a').querySelector('li')).toBeNull();
      expect(renderText('It costs $1.20. 3. x').querySelector('li')).toBeNull();
    });

    it.each([
      ['a list', '- One. Two'],
      ['a table', '| A. B | c |\n| - | - |\n| 1 | 2 |'],
      ['a link', '[One. Two](https://gno.land)'],
      ['bold text', '**One. Two**'],
      ['emphasis', '_One. Two_'],
      ['struck text', '~~One. Two~~'],
      ['a quote', '「一。二」です'],
      ['a small letter', 'gno.land vs. gnoswap. fine'],
    ])('is not cut out of %s', (_, text) => {
      const before = renderText(text);
      expect(before.querySelectorAll('p').length).toBeLessThanOrEqual(1);
      expect(before.textContent).not.toMatch(/[*[\]_~]/);
    });
  });
});
