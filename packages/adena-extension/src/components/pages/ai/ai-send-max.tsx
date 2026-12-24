import { readAmountAnswer } from '@adena-wallet/ai-sdk';
import { GAS_FEE_SAFETY_MARGIN } from '@common/constants/gas.constant';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import { getTransferLimitAmount } from '@common/utils/transfer-limit';
import { useAiTransactionFee } from '@hooks/ai/use-ai-transaction-fee';
import { useCurrentAccount } from '@hooks/use-current-account';
import { useIsInitializedAccount } from '@hooks/wallet/use-get-account-info';
import { useVestingLocked } from '@hooks/wallet/use-vesting-locked';
import BigNumber from 'bignumber.js';
import React, { ReactElement, useEffect, useState } from 'react';
import styled from 'styled-components';

import { AiButton } from './ai-button';
import { AiNote } from './ai-proposal-card';

interface SendMaxProps {
  chainId: string;
  owner: string;
  recipient: string;
}

/**
 * Asks the AI for a send of what is left after the network fee. It sends nothing:
 * the new proposal is reviewed and signed as usual.
 */
export const AiSendMax = ({ disabled, onAsk, ...send }: SendMaxProps & {
  disabled: boolean;
  onAsk: (message: string) => void;
}): ReactElement | null => {
  const [asked, setAsked] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { currentAddress } = useCurrentAccount();
  const initialized = useIsInitializedAccount(currentAddress);

  // Such an account is simulated with its real signature, and nothing is signed here.
  if (initialized === false) return null;
  return (
    <>
      <AiSendMaxButton
        asked={asked}
        disabled={disabled || asked || !initialized}
        problem={problem}
        onClick={(): void => {
          setProblem(null);
          setAsked(true);
        }}
      />
      {/* Mounted per click, so every amount comes from a balance read just now. */}
      {asked && (
        <MaxAmount
          {...send}
          onResult={(amount, reason): void => {
            setAsked(false);
            if (reason) setProblem(reason);
            else if (amount === null) setProblem('Nothing is left to send after the network fee.');
            else onAsk(`Send ${amount} ${GNOT_TOKEN.symbol} to ${send.recipient}`);
          }}
        />
      )}
    </>
  );
};

export const AiSendMaxButton = ({ asked = false, disabled = false, problem, onClick }: {
  asked?: boolean;
  disabled?: boolean;
  problem?: string | null;
  onClick: () => void;
}): ReactElement => (
  <>
    <AiButton $primary $fill disabled={disabled} onClick={onClick}>
      {asked ? 'Checking...' : 'Send max instead'}
    </AiButton>
    {problem && <Problem role='alert'>{problem}</Problem>}
  </>
);

const MaxAmount = ({ chainId, owner, recipient, onResult }: SendMaxProps & {
  /** The amount in GNOT, null when nothing is left, or why it is not known. */
  onResult: (amount: string | null, error?: string) => void;
}): null => {
  // The smallest send, only to learn what a send to this address costs.
  const { fee, balance, storageDeposit, error } = useAiTransactionFee({
    chainId,
    owner,
    messages: [{
      type: '/bank.MsgSend',
      value: { from_address: owner, to_address: recipient, amount: `1${GNOT_TOKEN.denom}` },
    }],
  });
  const { lockedAmount, isLoading } = useVestingLocked(owner);

  useEffect(() => {
    if (error) {
      onResult(null, error);
      return;
    }
    if (!fee || balance === null || isLoading) return;
    const units = (ugnot: BigNumber.Value): BigNumber => BigNumber(ugnot).shiftedBy(-GNOT_TOKEN.decimals);
    const max = getTransferLimitAmount({
      balance: units(balance),
      sessionSpendable: null,
      vestingLocked: lockedAmount,
      feeAmount: units(BigNumber(fee.gasFee).times(GAS_FEE_SAFETY_MARGIN).integerValue(BigNumber.ROUND_CEIL)
        .plus(storageDeposit)),
    });
    // Written like a typed amount, so three decimals are not read as thousands.
    onResult(max.isGreaterThan(0) ? readAmountAnswer(max.toFixed()) : null);
  }, [error, fee, balance, isLoading]);

  return null;
};

/** On its own line, under both buttons. */
const Problem = styled(AiNote)`
  flex: 1 0 100%;
  order: 1;
`;
