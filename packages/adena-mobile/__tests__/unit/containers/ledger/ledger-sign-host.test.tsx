import { act, fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { Platform } from 'react-native';

import { LedgerSignHost } from '../../../../src/containers/ledger/ledger-sign-host';
import { LedgerActivity, LedgerPhase } from '../../../../src/services/ledger.service';
import { createWrapper } from '../../../helpers/query-wrapper';
import { wrapPage } from '../../components/pages/render-page';

// Stands in for LedgerService: the test publishes the signing progress.
const fakeLedgerService = () => {
  let listener: ((activity: LedgerActivity) => void) | null = null;
  let activity: LedgerActivity = { phase: LedgerPhase.IDLE };

  return {
    getActivity: () => activity,
    onActivity: (next: (activity: LedgerActivity) => void) => {
      listener = next;
      return () => {
        listener = null;
      };
    },
    cancel: jest.fn(),
    publish: (next: LedgerActivity) => {
      activity = next;
      listener?.(next);
    },
  };
};

// The Modal is the only node that takes onRequestClose (Android back).
const modalNodes = () => screen.root!.queryAll(node => typeof node.props.onRequestClose === 'function');

const setup = async () => {
  const ledgerService = fakeLedgerService();
  const { Wrapper } = createWrapper({ ledgerService });

  await render(wrapPage(<Wrapper><LedgerSignHost /></Wrapper>));
  return { ledgerService };
};

describe('LedgerSignHost', () => {
  it('shows nothing while no Ledger request runs', async () => {
    await setup();

    expect(screen.queryByText('Confirm on your Ledger')).toBeNull();
  });

  it('follows the request from connecting to the confirmation on the device, then hides', async () => {
    const { ledgerService } = await setup();

    await act(async () => ledgerService.publish({ phase: LedgerPhase.CONNECTING, accountName: 'Ledger 1' }));
    expect(screen.getByText('Connecting to your Ledger')).toBeTruthy();

    await act(async () => ledgerService.publish({ phase: LedgerPhase.OPEN_APP, accountName: 'Ledger 1', locked: true }));
    expect(screen.getByText('Unlock your Ledger')).toBeTruthy();

    await act(async () => ledgerService.publish({ phase: LedgerPhase.CONFIRM, accountName: 'Ledger 1' }));
    expect(screen.getByText('Confirm on your Ledger')).toBeTruthy();
    expect(screen.getByText('Review the request on your Ledger and approve it to sign with Ledger 1.')).toBeTruthy();

    await act(async () => ledgerService.publish({ phase: LedgerPhase.IDLE }));
    expect(screen.queryByText('Confirm on your Ledger')).toBeNull();
  });

  it('cancels the request from the sheet', async () => {
    const { ledgerService } = await setup();

    await act(async () => ledgerService.publish({ phase: LedgerPhase.CONFIRM }));
    await fireEvent.press(screen.getByTestId('ledger-sign-cancel'));
    expect(ledgerService.cancel).toHaveBeenCalledTimes(1);
  });

  it('draws the sheet in a full-window overlay on iOS so it shows over native modal screens', async () => {
    const { ledgerService } = await setup();

    await act(async () => ledgerService.publish({ phase: LedgerPhase.CONFIRM }));
    const overlay = screen.getByTestId('ledger-sign-overlay');

    expect(modalNodes()).toHaveLength(0);
    expect(overlay.props.accessibilityViewIsModal).toBe(true);
    // The scrim covers the window, so the app behind takes no touches.
    expect(screen.getByTestId('sheet-scrim')).toBeTruthy();

    await fireEvent(overlay, 'accessibilityEscape');
    expect(ledgerService.cancel).toHaveBeenCalledTimes(1);
  });

  it('keeps the Modal on Android, where the back button cancels', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const { ledgerService } = await setup();

    await act(async () => ledgerService.publish({ phase: LedgerPhase.CONFIRM }));
    expect(screen.queryByTestId('ledger-sign-overlay')).toBeNull();

    const [modal] = modalNodes();

    await act(async () => modal.props.onRequestClose());
    expect(ledgerService.cancel).toHaveBeenCalledTimes(1);
  });
});
