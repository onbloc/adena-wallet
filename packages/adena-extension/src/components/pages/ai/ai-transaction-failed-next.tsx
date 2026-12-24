import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import type { AiActivity } from '@common/ai/ai-activity';
import { transferAsset } from '@common/ai/signed-calls';
import { OUT_OF_GAS } from '@common/ai/transaction-result';
import { toHexHash } from '@common/utils/hash-utils';
import { useOpenTransfer } from '@hooks/ai/use-open-transfer';
import { useTransactionResult } from '@hooks/ai/use-transaction-result';
import React, { ReactElement } from 'react';

import { AiNextList } from './ai-transaction-done';

/** What can follow a failed transaction. Nothing runs until it is clicked. */
export const AiFailedNext = ({ activity, request, canAsk, onAsk }: {
  activity: AiActivity;
  request: Pick<TransactionRequest, 'messages'>;
  canAsk: boolean;
  onAsk: (message: string) => void;
}): ReactElement => {
  const { result } = useTransactionResult(activity);
  const openTransfer = useOpenTransfer();
  const asset = transferAsset(request);
  const failed = result?.failure === OUT_OF_GAS ? 'run out of gas' : 'fail';
  const question = activity.hash
    ? `Why did this transaction ${failed}? Transaction hash: ${toHexHash(activity.hash)}`
    : 'Why did my last transaction fail?';
  return (
    <AiNextList
      items={[
        {
          key: 'explain',
          icon: 'chart',
          title: `Why did it ${failed}?`,
          description: 'Explain this failure',
          onClick: (): void => {
            if (canAsk) onAsk(question);
          },
        },
        ...(asset
          ? [{
              key: 'wallet',
              icon: 'send' as const,
              title: 'Send in Wallet instead',
              description: 'Open the manual send screen',
              onClick: (): void => openTransfer(asset),
            }]
          : []),
      ]}
    />
  );
};
