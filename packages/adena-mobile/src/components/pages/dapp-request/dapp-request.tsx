import React, { ReactElement } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DappRisk } from '../../../domain/dapp';
import { spacing } from '../../../theme';
import { Button, IconName, Skeleton } from '../../atoms';
import { Dialog, InlineAlert } from '../../molecules';
import { DappMessageList, DappMessageView } from './dapp-message-list';
import { DappPermissions, DappPermissionView } from './dapp-permissions';
import { useStyles } from './dapp-request.styles';
import { DappRequestRows } from './dapp-request-rows';
import { DappRequestTitle } from './dapp-request-title';
import { DappRequester } from './dapp-requester';
import { DappRiskNotice, DappRiskSubject, DappRiskView } from './dapp-risk-notice';

export interface DappRequestBodyProps {
  origin?: string;
  callerPackage?: string;
  // Network the request signs on.
  network?: string;
  accountName?: string;
  // Absent while the request is still being classified.
  risk?: DappRiskView;
  riskAcknowledged?: boolean;
  onAcknowledgeRisk?: (acknowledged: boolean) => void;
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
}

// Review content shared by the in-app sheet and the Android overlay.
export const DappRequestBody = (props: DappRequestBodyProps & { loadingHeight?: number }): ReactElement => (
  <>
    <DappRequester origin={props.origin} callerPackage={props.callerPackage} identityNotice={props.risk?.subject !== DappRiskSubject.APP} />
    {/* Blocks approval, so it leads the details. */}
    {props.error && <InlineAlert tone='error' title='This request cannot be completed' description={props.error} />}
    {props.risk && <DappRiskNotice risk={props.risk} acknowledged={props.riskAcknowledged} onAcknowledge={props.onAcknowledgeRisk} />}
    {props.permissions && <DappPermissions permissions={props.permissions} />}
    {props.loading && <Skeleton height={props.loadingHeight ?? 120} />}
    <DappMessageList
      messages={props.messages}
      expandedCode={props.expandedCode}
      onToggleCode={props.onToggleCode}
      codeReviewPending={props.codeReviewPending}
      danger={props.risk?.level === DappRisk.MALICIOUS}
    />
    <DappRequestRows memo={props.memo} network={props.network} fee={props.fee} accountName={props.accountName} />
    {props.feeWarning && <InlineAlert tone='warning' title='High network fee' description={props.feeWarning} />}
  </>
);

export interface DappRequestActionsProps {
  risk?: DappRiskView;
  approveLabel: string;
  approveIcon?: IconName;
  approving: boolean;
  canApprove: boolean;
  onApprove: () => void;
  onReject: () => void;
  approveTestID?: string;
  rejectTestID?: string;
}

// A malicious request is answered with a red "Reject"; anything else with "Cancel".
export const DappRequestActions = (props: DappRequestActionsProps): ReactElement => {
  const styles = useStyles();
  const malicious = props.risk?.level === DappRisk.MALICIOUS;

  return (
    <View style={styles.actions}>
      <Button
        label={malicious ? 'Reject' : 'Cancel'}
        tone={malicious ? 'destructiveTint' : 'secondary'}
        style={styles.action}
        disabled={props.approving}
        onPress={props.onReject}
        testID={props.rejectTestID}
      />
      <Button
        label={props.approveLabel}
        style={styles.action}
        leadingIcon={props.approveIcon}
        disabled={!props.canApprove}
        loading={props.approving}
        onPress={props.onApprove}
        testID={props.approveTestID}
      />
    </View>
  );
};

export interface DappRequestPageProps extends DappRequestBodyProps {
  title: string;
  accountName: string;
  approveLabel: string;
  approving: boolean;
  canApprove: boolean;
  onApprove: () => void;
  onReject: () => void;
  networkSwitch?: { visible: boolean; networkName: string; onConfirm: () => void; onCancel: () => void };
}

// In-app request sheet; the route presents it over the current screen.
export const DappRequestPage = ({ title, approveLabel, approving, canApprove, onApprove, onReject, networkSwitch, ...body }: DappRequestPageProps): ReactElement => {
  const styles = useStyles();
  const insets = useSafeAreaInsets();

  return (
    <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom + spacing.space12, spacing.space24) }]}>
      <View style={styles.handle} />
      <DappRequestTitle title={title} />
      <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent} bounces={false} keyboardShouldPersistTaps='handled'>
        <DappRequestBody {...body} />
      </ScrollView>
      <DappRequestActions
        risk={body.risk}
        approveLabel={approveLabel}
        approving={approving}
        canApprove={canApprove}
        onApprove={onApprove}
        onReject={onReject}
        approveTestID='dapp-approve'
        rejectTestID='dapp-reject'
      />
      {networkSwitch && (
        <Dialog
          visible={networkSwitch.visible}
          title='Switch network?'
          description={`Use ${networkSwitch.networkName} for this action.`}
          confirmLabel='Continue'
          onConfirm={networkSwitch.onConfirm}
          onCancel={networkSwitch.onCancel}
        />
      )}
    </View>
  );
};
