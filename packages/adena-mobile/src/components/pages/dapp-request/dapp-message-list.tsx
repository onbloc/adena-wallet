import React, { ReactElement, useState } from 'react';
import { Pressable, View } from 'react-native';

import { isTokenFunction } from '../../../domain/dapp';
import { LocalTokenIcon } from '../../../domain/token';
import { useThemeColors } from '../../../theme';
import { Button, Icon, Text } from '../../atoms';
import { InlineAlert, KeyValueRow, TokenImage } from '../../molecules';
import { TOKEN_ICON_SIZE, useStyles } from './dapp-message-list.styles';

export interface DappMessageView {
  title: string;
  details: { label: string; value: string }[];
  // Function a call names.
  functionName?: string;
  code?: { name: string; body: string }[];
  warning?: string;
  // A value transfer, headlined as "Sending". An unlisted token has no `token`: its raw amount and path are shown.
  sending?: {
    amount: string;
    // Formatted USD value, when priced.
    usd?: string;
    token?: { symbol: string; imageUrl?: string; localIcon?: LocalTokenIcon };
    tokenPath?: string;
  };
  // Receiving address of a send or token transfer, shown outside the collapsed details.
  recipient?: string;
}

export interface DappMessageListProps {
  messages: DappMessageView[];
  // Ids are `${messageIndex}:${fileIndex}`.
  expandedCode?: string[];
  onToggleCode?: (id: string) => void;
  codeReviewPending?: boolean;
  // Red border on every message, for a request flagged as malicious.
  danger?: boolean;
}

const HEADLINE_LABELS = ['Function', 'Amount'];
// The target realm and anything that can move funds stay visible while the other details are collapsed.
const PINNED_LABELS = ['Package', 'Send', 'Max deposit'];
const COIN_LABELS = ['Send', 'Max deposit'];

// "0 GNOT, 5foo" still attaches 5foo, so a coin list is zero only when every coin is.
const isZeroCoins = (value: string): boolean => value.split(',').every(coin => /^0(\.0+)?(\s|$)/.test(coin.trim()));

// Who may move the tokens and how much stay visible too, unless the transfer is already headlined.
const showsArguments = (message: DappMessageView): boolean => !message.sending && isTokenFunction(message.functionName);

const isPinned = (message: DappMessageView, detail: { label: string; value: string }): boolean =>
  (detail.label === 'Arguments' && showsArguments(message)) || (PINNED_LABELS.includes(detail.label) && !(COIN_LABELS.includes(detail.label) && isZeroCoins(detail.value)));

const lineCount = (body: string): number => body.split('\n').length;

const headlineOf = (message: DappMessageView): string | undefined =>
  message.details.find(detail => HEADLINE_LABELS.includes(detail.label))?.value;

// Shared by the in-app request screen and the Android sheet; details start collapsed (recipient, realm and attached funds stay visible) and code is shown in full.
export const DappMessageList = ({ messages, expandedCode = [], onToggleCode, codeReviewPending, danger }: DappMessageListProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const [opened, setOpened] = useState<number[]>([]);

  return (
    <>
      {messages.map((message, position) => ({ ...message, id: `${position}:${message.title}`, position })).map((message) => {
        const open = opened.includes(message.position);
        const headline = headlineOf(message);
        const { sending } = message;
        const handleToggleDetails = (): void =>
          setOpened(current => (open ? current.filter(item => item !== message.position) : [...current, message.position]));

        return (
          <View key={message.id} style={[styles.message, danger && styles.danger]} testID={`dapp-message-${message.position}`}>
            <View style={styles.kind}>
              <Icon name={sending ? 'send' : 'link'} size={14} color={colors.icon.primary} />
              <Text variant='meta' color='secondary'>{sending ? 'Sending' : message.title}</Text>
            </View>
            {sending
              ? (
                  <View style={styles.amountRow}>
                    <View style={styles.amount}>
                      <Text variant='section' numberOfLines={2} tabular>{sending.amount}</Text>
                      {sending.usd ? <Text variant='meta' color='secondary' tabular>{`(${sending.usd})`}</Text> : null}
                      {sending.tokenPath ? <Text variant='meta' color='secondary' selectable>{`${sending.tokenPath} · raw amount`}</Text> : null}
                    </View>
                    {sending.token
                      ? <TokenImage symbol={sending.token.symbol} imageUrl={sending.token.imageUrl} localIcon={sending.token.localIcon} size={TOKEN_ICON_SIZE} />
                      : null}
                  </View>
                )
              : headline ? <Text variant='section' numberOfLines={2}>{headline}</Text> : null}
            {message.recipient
              ? (
                  // In full: a shortened address is cheap to imitate with a look-alike.
                  <Text variant='body' color='secondary' style={styles.label} selectable tabular testID={`dapp-recipient-${message.position}`}>
                    {`To ${message.recipient}`}
                  </Text>
                )
              : null}
            {message.details.filter(detail => isPinned(message, detail)).map(detail => (
              <KeyValueRow key={detail.label} label={detail.label} value={detail.value} multiline={detail.value.includes('\n')} />
            ))}
            {message.warning ? <InlineAlert tone='warning' title={message.warning} /> : null}
            <Pressable
              accessibilityRole='button'
              accessibilityState={{ expanded: open }}
              onPress={handleToggleDetails}
              style={styles.toggle}
              testID={`dapp-details-toggle-${message.position}`}
            >
              <Icon name='info' size={16} color={colors.icon.primary} />
              <Text variant='meta' color='secondary' style={styles.toggleLabel}>{open ? 'Hide details' : 'View details'}</Text>
              <Icon name={open ? 'chevronUp' : 'chevronDown'} size={24} color={colors.icon.primary} />
            </Pressable>
            {open && message.details.filter(detail => !isPinned(message, detail)).map(detail => (
              <KeyValueRow
                key={detail.label}
                label={detail.label}
                value={detail.value}
                multiline={detail.value.includes('\n')}
              />
            ))}
            {open && message.code?.map((file, index) => {
              const id = `${message.position}:${index}`;
              const expanded = expandedCode.includes(id);
              const handleToggle = (): void => onToggleCode?.(id);

              return (
                <View key={id} style={styles.file}>
                  <View style={styles.fileHeader}>
                    <Text variant='meta' style={styles.fileName}>{`${file.name} · ${lineCount(file.body)} lines`}</Text>
                    <Button
                      label={expanded ? 'Hide code' : 'Show code'}
                      tone='tertiary'
                      size='compact'
                      fullWidth={false}
                      onPress={handleToggle}
                      testID={`dapp-code-toggle-${id}`}
                    />
                  </View>
                  {expanded && (
                    <Text selectable style={styles.code} testID={`dapp-code-body-${id}`}>{file.body}</Text>
                  )}
                </View>
              );
            })}
          </View>
        );
      })}
      {codeReviewPending ? <Text variant='meta' color='warning'>Open the details and every code file to enable approval.</Text> : null}
    </>
  );
};
