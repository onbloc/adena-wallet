import { fonts, getTheme } from '@styles/theme';
import React, { memo, ReactElement } from 'react';
import Markdown, { Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import styled from 'styled-components';

// No images: loading one would tell its host who reads the answer.
const ALLOWED_ELEMENTS = [
  'p', 'br', 'strong', 'em', 'del', 'a', 'ul', 'ol', 'li', 'code', 'pre', 'blockquote', 'hr',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
];

const REMARK_PLUGINS = [remarkGfm];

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

/** Renders an answer. The text is untrusted: no HTML, no images, web links only. */
export const AiMarkdown = memo(({ text }: { text: string }): ReactElement => (
  <Wrapper>
    <Markdown
      skipHtml
      allowedElements={ALLOWED_ELEMENTS}
      remarkPlugins={REMARK_PLUGINS}
      components={COMPONENTS}
    >
      {text}
    </Markdown>
  </Wrapper>
));
AiMarkdown.displayName = 'AiMarkdown';

const Wrapper = styled.div`
  ${fonts.body2Reg};
  width: 100%;
  overflow-wrap: anywhere;
  color: ${getTheme('neutral', '_2')};

  > * + * {
    margin-top: 8px;
  }

  h1, h2, h3, h4, h5, h6 {
    ${fonts.body1Bold};
  }

  strong, th {
    font-weight: 700;
  }

  em {
    font-style: italic;
  }

  a {
    color: ${getTheme('primary', '_4')};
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
`;
