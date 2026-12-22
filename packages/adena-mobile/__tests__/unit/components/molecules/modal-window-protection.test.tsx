import { act, fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { Platform } from 'react-native';

import { Dialog, PopoverMenu } from '../../../../src/components/molecules';
import { LedgerSignHost } from '../../../../src/containers/ledger/ledger-sign-host';
import NativeAdenaWindowProtection from '../../../../src/native/NativeAdenaWindowProtection';
import { LedgerActivity, LedgerPhase } from '../../../../src/services/ledger.service';
import { anchorPopovers } from '../../../helpers/popover';
import { createWrapper } from '../../../helpers/query-wrapper';
import { wrapPage } from '../pages/render-page';

jest.mock('../../../../src/native/NativeAdenaWindowProtection', () => ({
  __esModule: true,
  default: { filterObscuredTouchesInAllWindows: jest.fn() },
}));

const filter = jest.mocked(NativeAdenaWindowProtection!.filterObscuredTouchesInAllWindows);

// Stands for the native window appearing.
const showModal = async (): Promise<void> => {
  const [modal] = screen.container.queryAll(node => typeof node.props.onRequestClose === 'function');

  await act(async () => fireEvent(modal, 'show'));
};

const openDialog = async (): Promise<void> => {
  await render(wrapPage(<Dialog visible title='Remove?' confirmLabel='Remove' onConfirm={jest.fn()} onCancel={jest.fn()} />));
};

const openPopover = async (): Promise<void> => {
  anchorPopovers();
  await render(wrapPage(<PopoverMenu items={[{ key: 'hide', label: 'Hide', onPress: jest.fn() }]} />));
  await fireEvent.press(screen.getByRole('button', { name: 'More options' }));
};

const openLedgerSheet = async (): Promise<void> => {
  const activity: LedgerActivity = { phase: LedgerPhase.CONFIRM, accountName: 'Ledger 1' };
  const ledgerService = { getActivity: () => activity, onActivity: () => () => undefined, cancel: jest.fn() };
  const { Wrapper } = createWrapper({ ledgerService });

  await render(wrapPage(<Wrapper><LedgerSignHost /></Wrapper>));
};

describe('Modal window protection', () => {
  beforeEach(() => filter.mockReset());

  afterEach(() => jest.restoreAllMocks());

  it.each([['dialog', openDialog], ['popover menu', openPopover], ['Ledger sheet', openLedgerSheet]])('protects the %s window once it shows on Android', async (_name, open) => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await open();
    expect(filter).not.toHaveBeenCalled();

    await showModal();

    expect(filter).toHaveBeenCalledTimes(1);
  });

  it.each([['dialog', openDialog], ['popover menu', openPopover]])('leaves the %s alone on iOS', async (_name, open) => {
    await open();

    await showModal();

    expect(filter).not.toHaveBeenCalled();
  });

  it('keeps the dialog usable when the native call fails', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    filter.mockImplementation(() => {
      throw new Error('unavailable');
    });
    await openDialog();

    await showModal();

    expect(screen.getByText('Remove?')).toBeTruthy();
  });
});
