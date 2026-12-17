import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { DappRisk } from '../../../domain/dapp';
import { useThemeColors } from '../../../theme';
import { Checkbox, Icon, Text } from '../../atoms';
import { NOTICE_ICON_SIZE, useStyles } from './dapp-risk-notice.styles';

export const DappRiskSubject = {
  // Connect requests: the site itself.
  APP: 'app',
  // Transactions: the realms they call or the code they run.
  CONTRACT: 'contract',
} as const;

export type DappRiskSubject = (typeof DappRiskSubject)[keyof typeof DappRiskSubject];

export interface DappRiskView {
  level: DappRisk;
  subject: DappRiskSubject;
}

export interface DappRiskNoticeProps {
  risk: DappRiskView;
  // Requesting origin; an http(s) origin is called a site, anything else an app.
  origin?: string;
  acknowledged?: boolean;
  onAcknowledge?: (acknowledged: boolean) => void;
}

const TITLES: Record<Exclude<DappRisk, 'verified'>, Record<DappRiskSubject, string>> = {
  unverified: { app: 'Unverified app', contract: 'Unverified smart contract' },
  malicious: { app: 'Malicious app detected', contract: 'Malicious request detected' },
};

const WEB_ORIGIN = /^https?:\/\//i;

// Nothing for verified requests; a caution card when unverified; a blocking card with a risk checkbox when malicious.
export const DappRiskNotice = ({ risk, origin, acknowledged = false, onAcknowledge }: DappRiskNoticeProps): ReactElement | null => {
  const styles = useStyles();
  const colors = useThemeColors();

  if (risk.level === DappRisk.VERIFIED) {
    return null;
  }

  const fromSite = risk.subject === DappRiskSubject.APP && origin !== undefined && WEB_ORIGIN.test(origin);
  const title = risk.level === DappRisk.MALICIOUS && fromSite ? 'Malicious site detected' : TITLES[risk.level][risk.subject];

  if (risk.level === DappRisk.UNVERIFIED) {
    return (
      <View accessibilityRole='alert' style={styles.unverified} testID='dapp-risk-unverified'>
        <Icon name='info' size={NOTICE_ICON_SIZE} color={colors.icon.primary} />
        <View style={styles.texts}>
          <Text variant='row' color='warning'>{title}</Text>
          <Text variant='meta' color='secondary'>Make sure you trust this site before proceeding.</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.malicious} testID='dapp-risk-malicious'>
      <View accessibilityRole='alert' style={styles.heading}>
        <Icon name='info' size={NOTICE_ICON_SIZE} color={colors.icon.primary} />
        <Text variant='row' color='error' style={styles.headingTitle}>{title}</Text>
      </View>
      <Text variant='body' color='secondary' style={[styles.description, styles.indented]}>
        Signing messages or transactions from this app could result in the loss of funds.
      </Text>
      <View style={styles.acknowledge}>
        <Checkbox label='I understand the risks' value={acknowledged ? 'on' : 'off'} onChange={onAcknowledge} />
      </View>
    </View>
  );
};
