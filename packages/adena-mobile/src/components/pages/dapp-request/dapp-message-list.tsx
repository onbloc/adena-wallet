import React, { ReactElement, useState } from 'react';
import { Pressable, View } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Button, Icon, Text } from '../../atoms';
import { InlineAlert, KeyValueRow } from '../../molecules';
import { useStyles } from './dapp-message-list.styles';

export interface DappMessageView {
  title: string;
  details: { label: string; value: string }[];
  code?: { name: string; body: string }[];
  warning?: string;
}

export interface DappMessageListProps {
  messages: DappMessageView[];
  // Ids are `${messageIndex}:${fileIndex}`.
  expandedCode?: string[];
  onToggleCode?: (id: string) => void;
  codeReviewPending?: boolean;
}

const HEADLINE_LABELS = ['Function', 'Amount'];

const lineCount = (body: string): number => body.split('\n').length;

const headlineOf = (message: DappMessageView): string | undefined =>
  message.details.find(detail => HEADLINE_LABELS.includes(detail.label))?.value;

// Shared by the in-app request screen and the Android sheet; details start open and code is shown in full, never summarized.
export const DappMessageList = ({ messages, expandedCode = [], onToggleCode, codeReviewPending }: DappMessageListProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const [collapsed, setCollapsed] = useState<number[]>([]);

  return (
    <>
      {messages.map((message, position) => ({ ...message, id: `${position}:${message.title}`, position })).map((message) => {
        const open = !collapsed.includes(message.position);
        const headline = headlineOf(message);
        const handleToggleDetails = (): void =>
          setCollapsed(current => (open ? [...current, message.position] : current.filter(item => item !== message.position)));

        return (
          <View key={message.id} style={styles.message}>
            <View style={styles.kind}>
              <Icon name={message.title === 'Transfer' ? 'send' : 'link'} size={16} color={colors.icon.secondary} />
              <Text variant='meta' color='secondary'>{message.title}</Text>
            </View>
            {headline ? <Text variant='section' numberOfLines={2}>{headline}</Text> : null}
            {message.warning ? <InlineAlert tone='warning' title={message.warning} /> : null}
            <Pressable
              accessibilityRole='button'
              accessibilityState={{ expanded: open }}
              onPress={handleToggleDetails}
              style={styles.toggle}
              testID={`dapp-details-toggle-${message.position}`}
            >
              <Icon name='info' size={18} color={colors.icon.secondary} />
              <Text variant='meta' color='secondary' style={styles.toggleLabel}>{open ? 'Hide details' : 'View details'}</Text>
              <Icon name={open ? 'chevronUp' : 'chevronDown'} size={18} color={colors.icon.primary} />
            </Pressable>
            {open && message.details.map(detail => (
              <KeyValueRow
                key={detail.label}
                label={detail.label}
                value={detail.value}
                multiline={detail.value.length > 28 || detail.value.includes('\n')}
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
      {codeReviewPending ? <Text variant='meta' color='warning'>Open every code file to enable approval.</Text> : null}
    </>
  );
};
