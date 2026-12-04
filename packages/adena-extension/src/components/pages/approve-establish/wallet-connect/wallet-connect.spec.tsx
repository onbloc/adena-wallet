import { GlobalPopupStyle } from '@styles/global-style';
import theme from '@styles/theme';
import { render, screen } from '@testing-library/react';
import { Provider as JotaiProvider } from 'jotai';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import WalletConnect, { WalletConnectProps } from './wallet-connect';

describe('WalletConnect Component', () => {
  it('WalletConnect render', () => {
    const args: WalletConnectProps = {
      domain: '',
      loading: true,
      logo: '',
      app: '',
      processing: false,
      done: false,
      onClickConnect: () => {
        return;
      },
      onClickCancel: () => {
        return;
      },
      onResponse: () => {
        return;
      },
      onTimeout: () => {
        return;
      },
    };

    render(
      <JotaiProvider>
        <GlobalPopupStyle />
        <ThemeProvider theme={theme}>
          <WalletConnect {...args} />
        </ThemeProvider>
      </JotaiProvider>,
    );
  });
});

describe('WalletConnect requester', () => {
  it('shows the programs behind an agent request, shortening long paths in the middle', () => {
    const long = `/Applications/${'x'.repeat(700)}/claude`;
    render(
      <JotaiProvider>
        <ThemeProvider theme={theme}>
          <WalletConnect
            domain='claude-code.agent'
            loading={false}
            logo=''
            app='claude-code'
            requester={{ client: long, program: '/home/u/.adena-agent/adena-mcp' }}
            processing={false}
            done={false}
            onClickConnect={vi.fn()}
            onClickCancel={vi.fn()}
            onResponse={vi.fn()}
            onTimeout={vi.fn()}
          />
        </ThemeProvider>
      </JotaiProvider>,
    );

    expect(screen.getByText('Started by')).toBeTruthy();
    expect(screen.getByText(/…x+\/claude$/)).toBeTruthy();
    expect(screen.getByText('/home/u/.adena-agent/adena-mcp')).toBeTruthy();
  });
});
