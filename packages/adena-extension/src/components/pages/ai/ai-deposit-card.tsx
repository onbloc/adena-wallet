import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import { QRCodeCanvas } from 'qrcode.react';
import React, { ReactElement, useEffect, useRef, useState } from 'react';
import styled from 'styled-components';

import { AiButton, AiButtonRow, AiCard } from './ai-button';
import { AiIcon } from './ai-icons';
import { AiLabel } from './ai-layout';

export interface AiDepositCardProps {
  accountName: string;
  /** Null while it is being derived. */
  address: string | null;
  chainName: string;
  symbols: string[];
}

/** The address and its QR come from the wallet, never from the AI service. */
export const AiDepositCard = ({
  accountName,
  address,
  chainName,
  symbols,
}: AiDepositCardProps): ReactElement => {
  const qrRef = useRef<HTMLCanvasElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2_000);
    return () => clearTimeout(timer);
  }, [copied]);

  const onSave = (): void => {
    if (!qrRef.current || !address) return;
    const link = document.createElement('a');
    link.href = qrRef.current.toDataURL('image/png');
    link.download = `${address}.png`;
    link.click();
  };

  return (
    <>
      <Source>
        <AiIcon name='check' size={12} />
        <span>{`${accountName} · ${chainName}`}</span>
      </Source>
      <AiCard>
        <Row>
          <QrBox>
            {address && (
              <QRCodeCanvas
                ref={qrRef}
                value={address}
                size={416}
                marginSize={2}
                style={{ width: 104, height: 104 }}
              />
            )}
          </QrBox>
          <Address>
            <AiLabel>Your address</AiLabel>
            <b>{address ?? '...'}</b>
          </Address>
        </Row>
      </AiCard>
      <Hint>{`Send only ${symbols.join(' and ')} on ${chainName} to this address.`}</Hint>
      <AiButtonRow>
        <AiButton
          $primary
          $fill
          disabled={!address}
          onClick={(): void => {
            navigator.clipboard.writeText(address ?? '')
              .then(() => setCopied(true))
              .catch(console.warn);
          }}
        >
          <AiIcon name={copied ? 'check' : 'copy'} size={15} />
          {copied ? 'Copied' : 'Copy address'}
        </AiButton>
        <AiButton disabled={!address} onClick={onSave}>Save QR</AiButton>
      </AiButtonRow>
    </>
  );
};

const Source = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  gap: 6px;
  font-size: 12px;
  line-height: 18px;
  color: ${getTheme('neutral', '_3')};

  svg {
    color: ${getTheme('green', '_5')};
  }
`;

const Row = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  gap: 14px;
`;

const QrBox = styled.div`
  flex-shrink: 0;
  width: 104px;
  height: 104px;
  border-radius: 10px;
  overflow: hidden;
  background-color: ${getTheme('neutral', '_1')};
`;

const Address = styled.div`
  ${mixins.flex({ align: 'flex-start' })};
  min-width: 0;
  gap: 4px;

  b {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12.5px;
    font-weight: 600;
    line-height: 18px;
    word-break: break-all;
    color: ${getTheme('neutral', '_2')};
  }
`;

const Hint = styled.p`
  font-size: 12px;
  line-height: 17px;
  color: ${getTheme('neutral', '_3')};
`;
