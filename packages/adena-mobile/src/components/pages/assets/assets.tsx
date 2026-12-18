import React, { ReactElement, useState } from 'react';
import { Pressable, RefreshControl, View } from 'react-native';

import { useRefreshControlColors, useThemeColors } from '../../../theme';
import { Button, Icon, Text } from '../../atoms';
import { BottomSheet, Screen, TopBar } from '../../molecules';
import { AssetItemView } from '../../view-models';
import { AssetList, AssetListSkeleton } from '../wallet-home/asset-list';
import { useStyles } from './assets.styles';

export interface AssetsPageProps {
  // Tokens shown on Home.
  assets: AssetItemView[];
  assetsLoading?: boolean;
  // Tokens the user hid in Manage tokens; listed with their quantity only.
  hiddenAssets: AssetItemView[];
  refreshing: boolean;
  onRefresh: () => void;
  onOpenToken: (tokenId: string) => void;
  onBack: () => void;
}

const PLACEHOLDER_ROWS = 3;

// Every token of the account: the Home list, then the hidden tokens under a collapsible header.
export const AssetsPage = ({ assets, assetsLoading, hiddenAssets, refreshing, onRefresh, onOpenToken, onBack }: AssetsPageProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const refreshColors = useRefreshControlColors();
  const [hiddenExpanded, setHiddenExpanded] = useState(true);
  const [helpVisible, setHelpVisible] = useState(false);

  return (
    <Screen
      header={<TopBar title='Assets' onBack={onBack} />}
      refreshControl={<RefreshControl {...refreshColors} refreshing={refreshing} onRefresh={onRefresh} />}
    >
      {assetsLoading ? <AssetListSkeleton count={PLACEHOLDER_ROWS} /> : <AssetList assets={assets} onOpen={onOpenToken} testID='assets-token-list' />}
      {hiddenAssets.length > 0 && (
        <View style={styles.hiddenSection}>
          <Pressable
            accessibilityRole='button'
            accessibilityState={{ expanded: hiddenExpanded }}
            onPress={() => setHiddenExpanded(value => !value)}
            testID='assets-hidden-tokens'
            style={({ pressed }) => [styles.hiddenHeader, pressed && styles.pressed]}
          >
            <Text variant='section' color='secondary'>{`Hidden tokens (${hiddenAssets.length})`}</Text>
            <Icon name={hiddenExpanded ? 'chevronUp' : 'chevronDown'} size={16} color={colors.icon.secondary} />
          </Pressable>
          {hiddenExpanded && (
            <>
              <AssetList assets={hiddenAssets} onOpen={onOpenToken} quantityOnly testID='assets-hidden-token-list' />
              <Pressable
                accessibilityRole='button'
                onPress={() => setHelpVisible(true)}
                testID='assets-hidden-tokens-help'
                style={({ pressed }) => [styles.learnMore, pressed && styles.pressed]}
              >
                <Icon name='info' size={16} color={colors.icon.primary} />
                <Text variant='meta'>Learn more about hidden tokens</Text>
              </Pressable>
            </>
          )}
        </View>
      )}
      <BottomSheet
        visible={helpVisible}
        icon='eyeOff'
        title='Hidden tokens'
        description='These are tokens you hid from Manage tokens or a token’s menu. They stay in your wallet but are left out of your total balance. Show them again from the same place.'
        onClose={() => setHelpVisible(false)}
      >
        <Button label='Got it' onPress={() => setHelpVisible(false)} />
      </BottomSheet>
    </Screen>
  );
};
