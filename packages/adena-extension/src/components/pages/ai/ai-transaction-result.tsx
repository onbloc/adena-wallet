import type { AiActivity } from '@common/ai/ai-activity';
import { formatCoins } from '@common/ai/transaction-text';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import { toHexHash } from '@common/utils/hash-utils';
import { TransactionResultState, useTransactionResult } from '@hooks/ai/use-transaction-result';
import { useTokenMetainfo } from '@hooks/use-token-metainfo';
import BigNumber from 'bignumber.js';
import dayjs from 'dayjs';
import React, { ReactElement } from 'react';

import { AiButton } from './ai-button';
import { AiFactRow, AiFacts, AiNote } from './ai-proposal-card';

/** The amount of an asset without its sign, as the wallet knows its token. */
export type FormatAsset = (asset: string, amount: string) => string;

const formatNumber = (value: string): string => BigNumber(value).toFormat();

export const AiTransactionResult = ({ activity }: { activity: AiActivity }): ReactElement => {
  const state = useTransactionResult(activity);
  const { resolveTransactionAmount } = useTokenMetainfo();
  const formatAsset: FormatAsset = (asset, amount) => {
    if (asset === GNOT_TOKEN.denom) return formatCoins(`${amount}${asset}`);
    const { value, denom, resolved } = resolveTransactionAmount({ value: amount, denom: asset });
    return resolved ? `${formatNumber(value)} ${denom}` : `${formatNumber(amount)} base units`;
  };
  return <AiResultPanel hash={activity.hash ?? ''} {...state} formatAsset={formatAsset} />;
};

/** Everything here comes from the block. What could not be read is left out. */
export const AiResultPanel = (
  { hash, result, loading, retry, formatAsset }: TransactionResultState & { hash: string; formatAsset: FormatAsset },
): ReactElement => (
  <>
    {result?.failure && <AiNote>{`Reason: ${result.failure}`}</AiNote>}
    <AiFacts aria-label='Transaction result'>
      {result?.changes.map(({ asset, amount }, index) => {
        const paid = amount.startsWith('-');
        return (
          <div key={`${asset}|${index}`}>
            <dt>{paid ? 'Paid' : 'Received'}</dt>
            <dd>
              {`${paid ? '-' : '+'}${formatAsset(asset, amount.replace('-', ''))}`}
              {asset !== GNOT_TOKEN.denom && <small>{asset}</small>}
            </dd>
          </div>
        );
      })}
      {result && !BigNumber(result.storageUgnot).isZero() && !result.failure && (
        <AiFactRow
          name={result.storageUgnot.startsWith('-') ? 'Storage deposit returned' : 'Storage deposit'}
          value={formatCoins(`${result.storageUgnot.replace('-', '')}${GNOT_TOKEN.denom}`)}
        />
      )}
      {/* A transaction refused before it ran is not charged, and the block does not say which it was. */}
      {result?.fee && <AiFactRow name={result.failure ? 'Network fee, if charged' : 'Network fee'} value={formatCoins(result.fee)} />}
      {result?.gasUsed && <AiFactRow name='Gas used' value={`${formatNumber(result.gasUsed)} / ${formatNumber(result.gasWanted)}`} />}
      {result && <AiFactRow name='Block' value={formatNumber(String(result.height))} />}
      {result?.time && <AiFactRow name='Time' value={dayjs(result.time).format('MMM D, YYYY HH:mm:ss')} />}
      <div className='long'>
        <dt>Transaction hash</dt>
        <dd>{toHexHash(hash)}</dd>
      </div>
    </AiFacts>
    {!result && (loading
      ? <AiNote role='status'>Reading the details from the network...</AiNote>
      : (
          <>
            <AiNote role='status'>The details could not be read from the network yet.</AiNote>
            <AiButton $height={34} onClick={retry}>Read the details again</AiButton>
          </>
        ))}
  </>
);
