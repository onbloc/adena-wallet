import { getTheme } from '@styles/theme';
import React, { memo, ReactElement } from 'react';
import Markdown, { Components } from 'react-markdown';
import remarkCjkFriendly from 'remark-cjk-friendly/parseOnly';
import remarkGfm from 'remark-gfm';
import styled, { css, keyframes, RuleSet } from 'styled-components';

import { MASK_CLASS, rehypeMaskNumbers } from './ai-number-mask';

// No images: loading one would tell its host who reads the answer.
const ALLOWED_ELEMENTS = [
  'p', 'br', 'strong', 'em', 'del', 'a', 'ul', 'ol', 'li', 'code', 'pre', 'blockquote', 'hr',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
];

// CommonMark alone leaves `**` of Korean, Japanese and Chinese text on screen: `**1개(2)**입니다`.
const REMARK_PLUGINS = [remarkGfm, remarkCjkFriendly];
// Only the bar is a span, so it is let through only while a number is hidden.
const MASKED_ELEMENTS = [...ALLOWED_ELEMENTS, 'span'];
const MASK_PLUGINS = [rehypeMaskNumbers];

const hostOf = (href: string | undefined): string | null => {
  try {
    const url = new URL(href ?? '');
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.host : null;
  }
  catch {
    return null;
  }
};

const COMPONENTS: Components = {
  a: ({ href, children }) => {
    const host = hostOf(href);
    if (!host) return <span>{children}</span>;
    return (
      <a href={href} title={href} target='_blank' rel='noopener noreferrer'>
        {children}
        {/* The text can name another site than the one that opens. */}
        {children !== href && ` (${host})`}
      </a>
    );
  },
};

// A short first line or sentence is the answer itself; the rest explains it.
const MAX_LEAD_LENGTH = 100;
// A list, heading, quote, table or code block cannot be cut into paragraphs, and a cut must not make one.
const BLOCK_START = /^(?:[-*+](?:\s|$)|[#>|]|\d+[.)](?:\s|$)|`{3}|~{3})/;
// With the marks that close bold text or a quote. A small letter goes on with the sentence,
// and so does text right after a quote that closes: 「送金しました。」と表示されます.
const SENTENCE_END = new RegExp([
  /[.!?]+[*_~)"'”’]*(?=\s+[^\sa-z])/,
  /[。！？]+[*_~]*(?=[^\s。！？*_~)"'”’」』）])/,
  /[。！？]+[*_~)"'”’」』）]*(?=\s+\S)/,
].map(({ source }) => source).join('|'), 'g');
const ABBREVIATION = /(?:^|[\s(])(?:(?:[a-z]\.)*[a-z]|approx|vs|etc|no|est|min|max|incl|dr|mr|ms|mrs|inc|ltd|co)\.$/i;
const PAIRS = ['[]', '()', '（）', '「」', '『』', '“”'];
// An underscore inside a name or a path marks nothing.
const EMPHASIS = /(?<![A-Za-z0-9])_|_(?![A-Za-z0-9])/g;

/** Whether no bold text, code, quote or link is left open, which a new paragraph would break. */
const isClosed = (text: string): boolean => {
  const count = (mark: string): number => text.split(mark).length - 1;
  return ['**', '*', '`', '~~'].every(mark => count(mark) % 2 === 0)
    && (text.match(EMPHASIS)?.length ?? 0) % 2 === 0
    && PAIRS.every(([open, close]) => count(open) === count(close));
};

/**
 * Gives the first sentence its own paragraph as soon as the next one starts. The size of
 * the answer then stays while its first line grows, and the same text always looks the same.
 */
const withLead = (text: string): { text: string; lead: boolean } => {
  const trimmed = text.trimStart();
  const [line] = trimmed.split('\n', 1);
  if (!BLOCK_START.test(line) && !line.includes('|')) {
    for (const match of line.matchAll(SENTENCE_END)) {
      const end = match.index + match[0].length;
      if (end > MAX_LEAD_LENGTH) break;
      const sentence = line.slice(0, end);
      const rest = trimmed.slice(end).trimStart();
      // "2026. 12. 28." is one date.
      const inNumber = /\d\.$/.test(sentence) && /^\d/.test(rest);
      if (inNumber || ABBREVIATION.test(sentence) || BLOCK_START.test(rest) || !isClosed(sentence)) continue;
      return { text: `${sentence}\n\n${rest}`, lead: true };
    }
  }
  return { text, lead: line.length <= MAX_LEAD_LENGTH };
};

/** Renders an answer. The text is untrusted: no HTML, no images, web links only. */
export const AiMarkdown = memo(({ text, maskNumbers = false }: {
  text: string;
  /** The text is still being written, so its last number may not be complete. */
  maskNumbers?: boolean;
}): ReactElement => {
  const shown = withLead(text);
  return (
    <Wrapper $lead={shown.lead}>
      <Markdown
        skipHtml
        allowedElements={maskNumbers ? MASKED_ELEMENTS : ALLOWED_ELEMENTS}
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={maskNumbers ? MASK_PLUGINS : undefined}
        components={COMPONENTS}
      >
        {shown.text}
      </Markdown>
    </Wrapper>
  );
});
AiMarkdown.displayName = 'AiMarkdown';

const LEAD = css`
  > p:first-child {
    font-size: 15px;
    font-weight: 600;
    line-height: 21px;
    color: ${getTheme('neutral', '_1')};

    strong {
      color: inherit;
    }
  }
`;

const pulse = keyframes`
  50% {
    opacity: 0.45;
  }
`;

const Wrapper = styled.div<{ $lead: boolean }>`
  width: 100%;
  font-size: 13px;
  line-height: 19px;
  overflow-wrap: anywhere;
  color: ${({ $lead, theme }): string => ($lead ? theme.neutral._3 : theme.neutral._2)};
  ${({ $lead }): RuleSet | false => $lead && LEAD}

  > * + * {
    margin-top: 8px;
  }

  h1, h2, h3, h4, h5, h6 {
    font-size: 15px;
    font-weight: 600;
    line-height: 21px;
    color: ${getTheme('neutral', '_1')};
  }

  strong, th {
    font-weight: 700;
    color: ${getTheme('neutral', '_2')};
  }

  em {
    font-style: italic;
  }

  a {
    color: ${getTheme('neutral', '_2')};
    text-decoration: underline;
  }

  ul, ol {
    padding-left: 20px;
  }

  ul > li {
    list-style: disc;
  }

  ol > li {
    list-style: decimal;
  }

  code {
    font-family: monospace;
    font-size: 12px;
  }

  pre, table {
    display: block;
    max-width: 100%;
    overflow-x: auto;
  }

  pre {
    padding: 10px;
    border-radius: 8px;
    background-color: ${getTheme('neutral', '_9')};
  }

  th, td {
    padding: 4px 8px;
    border: 1px solid ${getTheme('neutral', '_7')};
    text-align: left;
  }

  blockquote {
    margin: 8px 0 0;
    padding-left: 10px;
    border-left: 2px solid ${getTheme('neutral', '_5')};
  }

  hr {
    border: none;
    border-top: 1px solid ${getTheme('neutral', '_7')};
  }

  .${MASK_CLASS} {
    display: inline-block;
    height: 14px;
    vertical-align: -2px;
    border-radius: 5px;
    background-color: ${getTheme('neutral', '_7')};
    animation: ${pulse} 1.4s ease-in-out infinite;

    @media (prefers-reduced-motion: reduce) {
      animation: none;
    }
  }
`;
