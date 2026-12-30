import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import React, { ReactElement, ReactNode } from 'react';
import styled from 'styled-components';

import { AiLabel } from './ai-layout';

/** One row per fact, the name on the left and the value on the right. */
export const AiValueRows = styled.dl`
  padding: 4px 14px;
  border: 1px solid ${getTheme('neutral', '_7')};
  border-radius: 16px;
  background-color: ${getTheme('neutral', '_9')};

  > div {
    ${mixins.flex({ direction: 'row', justify: 'space-between' })};
    min-height: 32px;
    gap: 8px;
    padding: 4px 0;
    font-size: 13px;
    line-height: 18px;
  }

  > div.long {
    ${mixins.flex({ align: 'stretch' })};
    gap: 2px;
    padding: 7px 0;
  }

  > div + div {
    border-top: 1px solid ${getTheme('neutral', '_7')};
  }

  dt {
    ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
    flex-shrink: 0;
    gap: 6px;
    color: ${getTheme('neutral', '_3')};
  }

  dd {
    min-width: 0;
    font-weight: 600;
    text-align: right;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    color: ${getTheme('neutral', '_2')};

    small {
      display: block;
      font-size: 11px;
      font-weight: 400;
      line-height: 15px;
      color: ${getTheme('neutral', '_3')};
    }
  }

  .long dd {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
    text-align: left;
    word-break: break-all;
  }
`;

export const AiValueRow = ({ name, value, prefix, tag, sub }: {
  name: string;
  value: ReactNode;
  /** Said before the value in a quieter tone. */
  prefix?: string | null;
  tag?: string | null;
  /** A second line under the value. */
  sub?: string | null;
}): ReactElement => (
  <div>
    <dt>{name}</dt>
    <dd>
      {tag && <RowTag>{tag}</RowTag>}
      {prefix && <Prefix>{prefix}</Prefix>}
      {value === '' ? '""' : value}
      {sub && <small>{sub}</small>}
    </dd>
  </div>
);

/** The contract a call goes to; the path comes from the transaction that is signed. */
export const AiRealmBlock = ({ path, known, summary }: {
  path: string;
  /** The wallet knows this realm itself. */
  known: boolean;
  summary: string;
}): ReactElement => (
  <RealmBox aria-label='Realm'>
    <header>
      <AiLabel>Realm</AiLabel>
      {known && <KnownTag>Known to Adena</KnownTag>}
    </header>
    <b>{path}</b>
    <p>{summary}</p>
  </RealmBox>
);

const Prefix = styled.span`
  margin-right: 6px;
  font-weight: 500;
  white-space: nowrap;
  color: ${getTheme('neutral', '_3')};
`;

const RowTag = styled.span`
  display: inline-block;
  margin-right: 6px;
  padding: 0 6px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 500;
  line-height: 18px;
  background-color: ${getTheme('neutral', '_7')};
`;

const RealmBox = styled.section`
  ${mixins.flex({ align: 'stretch' })};
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid ${getTheme('neutral', '_7')};
  border-radius: 14px;
  background-color: ${getTheme('neutral', '_9')};

  header {
    ${mixins.flex({ direction: 'row', justify: 'space-between' })};
    gap: 8px;
  }

  b {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12.5px;
    font-weight: 600;
    line-height: 18px;
    word-break: break-all;
  }

  p {
    font-size: 11.5px;
    line-height: 15px;
    overflow-wrap: anywhere;
    color: ${getTheme('neutral', '_3')};
  }
`;

const KnownTag = styled.span`
  padding: 0 6px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 600;
  line-height: 18px;
  white-space: nowrap;
  color: ${getTheme('green', '_5')};
  background-color: ${getTheme('neutral', '_7')};
`;
