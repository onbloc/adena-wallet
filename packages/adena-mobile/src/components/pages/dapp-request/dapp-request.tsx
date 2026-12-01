import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { formatAddress } from '../../../utils/address';
import { Button, Skeleton } from '../../atoms';
import { Dialog, InlineAlert, KeyValueRow, Screen } from '../../molecules';
import { DappMessageList, DappMessageView } from './dapp-message-list';
import { DappPermissions, DappPermissionView } from './dapp-permissions';
import { styles } from './dapp-request.styles';
import { DappRequestTitle } from './dapp-request-title';
import { DappRequester } from './dapp-requester';

export interface DappRequestPageProps {
  title: string;
  dappName: string;
  origin: string;
  callerPackage?: string;
  networkName: string;
  accountName: string;
  address: string;
  // Connect requests list what approving grants.
  permissions?: DappPermissionView[];
  messages: DappMessageView[];
  fee?: string;
  feeWarning?: string;
  memo?: string;
  expandedCode?: string[];
  onToggleCode?: (id: string) => void;
  codeReviewPending?: boolean;
  loading: boolean;
  error?: string;
  approveLabel: string;
  approving: boolean;
  canApprove: boolean;
  onApprove: () => void;
  onReject: () => void;
  networkSwitch?: { visible: boolean; networkName: string; onConfirm: () => void; onCancel: () => void };
}

export const DappRequestPage = (props: DappRequestPageProps): ReactElement => (
  <Screen
    footer={(
      <View style={styles.actions}>
        <Button label='Cancel' tone='secondary' style={styles.action} disabled={props.approving} onPress={props.onReject} testID='dapp-reject' />
        <Button
          label={props.approveLabel}
          style={styles.action}
          disabled={!props.canApprove}
          loading={props.approving}
          onPress={props.onApprove}
          testID='dapp-approve'
        />
      </View>
    )}
  >
    <DappRequestTitle title={props.title} />
    <DappRequester dappName={props.dappName} origin={props.origin} callerPackage={props.callerPackage} />
    {/* Blocks approval, so it leads the details. */}
    {props.error && <InlineAlert tone='error' title='This request cannot be completed' description={props.error} />}
    {props.permissions && <DappPermissions permissions={props.permissions} />}
    {props.loading && <Skeleton height={120} />}
    <DappMessageList
      messages={props.messages}
      expandedCode={props.expandedCode}
      onToggleCode={props.onToggleCode}
      codeReviewPending={props.codeReviewPending}
    />
    <View>
      {props.memo ? <KeyValueRow label='Memo' value={props.memo} multiline /> : null}
      <KeyValueRow label='Network' value={props.networkName} />
      {props.fee && <KeyValueRow label='Network cost' value={props.fee} />}
      <KeyValueRow label='Wallet' value={props.accountName} />
      <KeyValueRow label='Address' value={formatAddress(props.address)} />
    </View>
    {props.feeWarning && <InlineAlert tone='warning' title='High network fee' description={props.feeWarning} />}
    {props.networkSwitch && (
      <Dialog
        visible={props.networkSwitch.visible}
        title='Switch network?'
        description={`Use ${props.networkSwitch.networkName} for this action.`}
        confirmLabel='Continue'
        onConfirm={props.networkSwitch.onConfirm}
        onCancel={props.networkSwitch.onCancel}
      />
    )}
  </Screen>
);
