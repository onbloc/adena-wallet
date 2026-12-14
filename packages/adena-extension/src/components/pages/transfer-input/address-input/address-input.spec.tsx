import { GlobalPopupStyle } from '@styles/global-style';
import theme from '@styles/theme';
import { fireEvent, render, screen } from '@testing-library/react';
import { Provider as JotaiProvider } from 'jotai';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import AddressInput, { AddressInputProps } from './address-input';

describe('AddressInput Component', () => {
  it('AddressInput render', () => {
    const args: AddressInputProps = {
      opened: false,
      hasError: false,
      errorMessage: 'Invalid address',
      selected: false,
      selectedName: 'Account 1',
      selectedDescription: '(g1ff...jpae)',
      address: '',
      addressBookInfos: [],
      onClickInputIcon: () => {
        return;
      },
      onChangeAddress: () => {
        return;
      },
      onClickAddressBook: () => {
        return;
      },
    };

    render(
      <JotaiProvider>
        <GlobalPopupStyle />
        <ThemeProvider theme={theme}>
          <AddressInput {...args} />
        </ThemeProvider>
      </JotaiProvider>,
    );
  });

  describe('address book list', () => {
    const renderOpened = (onCloseList: () => void, opened = true): void => {
      render(
        <JotaiProvider>
          <ThemeProvider theme={theme}>
            <button type='button'>outside</button>
            <AddressInput
              opened={opened}
              hasError={false}
              selected={false}
              selectedName=''
              selectedDescription=''
              address=''
              addressBookInfos={[]}
              onClickInputIcon={vi.fn()}
              onChangeAddress={vi.fn()}
              onClickAddressBook={vi.fn()}
              onCloseList={onCloseList}
            />
          </ThemeProvider>
        </JotaiProvider>,
      );
    };

    it('closes on a press outside the input', () => {
      const onCloseList = vi.fn();
      renderOpened(onCloseList);

      fireEvent.pointerDown(screen.getByText('outside'));

      expect(onCloseList).toHaveBeenCalledTimes(1);
    });

    it('stays open on a press inside the input', () => {
      const onCloseList = vi.fn();
      renderOpened(onCloseList);

      fireEvent.pointerDown(screen.getByPlaceholderText('Recipient’s Gno.land Address'));

      expect(onCloseList).not.toHaveBeenCalled();
    });

    it('ignores outside presses while closed', () => {
      const onCloseList = vi.fn();
      renderOpened(onCloseList, false);

      fireEvent.pointerDown(screen.getByText('outside'));

      expect(onCloseList).not.toHaveBeenCalled();
    });
  });
});
