import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useRef, useState } from 'react';

import { JS_SHEET, SheetPresentation } from '../../../components/molecules';
import { ReceivePage, ReceiveView } from '../../../components/pages';
import { LocalTokenIcon } from '../../../domain/token';
import { useCopyToClipboard } from '../../../hooks/use-copy-to-clipboard';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';

// Bundled icons are named after the native coin's symbol.
const LOCAL_ICONS: LocalTokenIcon[] = ['gnot', 'atone', 'photon'];

export const ReceiveScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'Receive'>): ReactElement => {
  const { account, address, network } = useWalletSnapshot();
  const copy = useCopyToClipboard();
  const [view, setView] = useState<ReceiveView>(route.params?.view === 'qr' ? 'qr' : 'options');
  // Copy closes the sheet; a second tap during the exit must not pop the screen below.
  const closingRef = useRef(false);

  // Chain plus network, as on Home: "Mainnet" alone is ambiguous across chains.
  const networkLabel = `${network.chainName} ${network.networkName}`;

  const handleCopy = (): void => {
    if (closingRef.current) {
      return;
    }

    closingRef.current = true;
    copy(address);
    navigation.goBack();
  };

  const handleShowQr = (): void => setView('qr');

  // The sheet is replaced rather than stacked under the next screen.
  const handleOpenNetworks = (): void => navigation.replace('Networks');

  // A sheet opened from a recipient scan sends the next scan back to that recipient field.
  const returnKey = route.params?.returnKey;
  const handleScan = (): void => (returnKey ? navigation.replace('QrScanner', { returnKey }) : navigation.replace('QrScanner'));

  const page = (
    <ReceivePage
      view={view}
      accountName={account?.name ?? ''}
      address={address}
      networkName={networkLabel}
      tokenSymbol={network.nativeToken.symbol}
      tokenLocalIcon={LOCAL_ICONS.find(icon => icon === network.nativeToken.symbol.toLowerCase())}
      onCopy={handleCopy}
      onShowQr={handleShowQr}
      onClose={navigation.goBack}
      onOpenNetworks={handleOpenNetworks}
      onScan={handleScan}
    />
  );

  return JS_SHEET ? <SheetPresentation dismissible onDismiss={navigation.goBack}>{page}</SheetPresentation> : page;
};
