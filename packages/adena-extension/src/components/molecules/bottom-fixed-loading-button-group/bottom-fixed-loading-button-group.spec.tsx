import theme from '@styles/theme';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import { BottomFixedLoadingButtonGroup } from '.';

const renderGroup = (loading: boolean, onClick: () => void): void => {
  render(
    <ThemeProvider theme={theme}>
      <BottomFixedLoadingButtonGroup
        leftButton={{ text: 'Cancel', onClick: vi.fn() }}
        rightButton={{ primary: true, loading, text: 'Approve', onClick }}
      />
    </ThemeProvider>,
  );
};

describe('BottomFixedLoadingButtonGroup', () => {
  it('forwards a click on an idle button', () => {
    const onClick = vi.fn();
    renderGroup(false, onClick);

    fireEvent.click(screen.getByText('Approve'));

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('ignores clicks while the button shows its spinner', () => {
    const onClick = vi.fn();
    renderGroup(true, onClick);

    fireEvent.click(screen.getAllByRole('button')[1]);

    expect(onClick).not.toHaveBeenCalled();
  });
});
