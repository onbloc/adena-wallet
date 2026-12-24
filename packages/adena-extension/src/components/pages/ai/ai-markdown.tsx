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
// Only the bars are spans, so they are let through only while numbers are hidden.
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

// A short first line is the answer itself; the rest explains it.
const MAX_LEAD_LENGTH = 100;
const hasLead = (text: string): boolean => text.trimStart().split('\n', 1)[0].length <= MAX_LEAD_LENGTH;

/** Renders an answer. The text is untrusted: no HTML, no images, web links only. */
export const AiMarkdown = memo(({ text, maskNumbers = false }: { text: string; maskNumbers?: boolean }): ReactElement => (
  <Wrapper $lead={hasLead(text)}>
    <Markdown
      skipHtml
      allowedElements={maskNumbers ? MASKED_ELEMENTS : ALLOWED_ELEMENTS}
      remarkPlugins={REMARK_PLUGINS}
      rehypePlugins={maskNumbers ? MASK_PLUGINS : undefined}
      components={COMPONENTS}
    >
      {text}
    </Markdown>
  </Wrapper>
));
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
