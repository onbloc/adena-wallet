import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import type { AiActivity } from '@common/ai/ai-activity';
import { AddressBookUnreadableError } from '@repositories/wallet';
import theme from '@styles/theme';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RoutePath } from '@types';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import { AiNextActions } from './ai-next-actions';

const mocks = vi.hoisted(() => ({ navigate: vi.fn(), getAddressBook: vi.fn() }));

vi.mock('@hooks/use-app-navigate', () => ({ default: (): unknown => ({ navigate: mocks.navigate }) }));
vi.mock('@hooks/use-context', () => ({
  useAdenaContext: (): unknown => ({ addressBookService: { getAddressBook: mocks.getAddressBook } }),
}));

const OWNER = `g1${'q'.repeat(38)}`;
const TO = `g1${'p'.repeat(38)}`;
const request = {
  proposalId: 'p',
  chainId: 'onyx-1',
  owner: OWNER,
  expiresAt: Date.now() + 60_000,
  messages: [{ type: '/bank.MsgSend', value: { from_address: OWNER, to_address: TO, amount: '1ugnot' } }],
} as unknown as TransactionRequest;

const show = (): void => {
  render(
    <ThemeProvider theme={theme}>
      <AiNextActions
        activity={{ updatedAt: 0 } as AiActivity}
        request={request}
        actions={[]}
        recipient={undefined}
        awaited={false}
        onAsk={vi.fn()}
      />
    </ThemeProvider>,
  );
};

describe('AiNextActions', () => {
  beforeEach(() => vi.clearAllMocks());

  it('opens the contact form with an empty list when the address book does not open', async () => {
    mocks.getAddressBook.mockRejectedValue(new AddressBookUnreadableError('key'));
    show();
    fireEvent.click(screen.getByText('Save g1pp...pppp as a contact'));
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith(RoutePath.AddAddress, {
      state: { status: 'add', curr: { id: '', name: '', address: TO, createdAt: '' }, addressList: [] },
    }));
  });

  it('opens nothing when the address book cannot be read at all', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mocks.getAddressBook.mockRejectedValue(new Error('locked'));
    show();
    fireEvent.click(screen.getByText('Save g1pp...pppp as a contact'));
    await waitFor(() => expect(warn).toHaveBeenCalled());
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
});
