import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import { AiActivity, AiActivityState } from '@common/ai/ai-activity';
import { AiContext, AiContextProps } from '@common/provider/ai/ai-context';
import { AiActivityList } from '@components/pages/ai/ai-activity-list';
import { AiComposer } from '@components/pages/ai/ai-composer';
import { AiIconButton, AiLayout, AiPageHeader } from '@components/pages/ai/ai-layout';
import { AiMessages } from '@components/pages/ai/ai-messages';
import { AiModeButton } from '@components/pages/ai/ai-mode-button';
import { AiNotice } from '@components/pages/ai/ai-notice';
import { AiPortfolio } from '@components/pages/ai/ai-portfolio';
import { AiPriceCard } from '@components/pages/ai/ai-price-card';
import { AiProposalCard } from '@components/pages/ai/ai-proposal-card';
import { AiRow } from '@components/pages/ai/ai-row';
import { AiRunLimits } from '@components/pages/ai/ai-run-limits';
import { Labs } from '@pages/popup/certify/labs';
import type { Meta, StoryObj } from '@storybook/react-vite';
import React, { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';

const noop = (): void => undefined;
const noopAsync = async (): Promise<void> => undefined;

const context: AiContextProps = {
  available: true,
  loaded: true,
  labsEnabled: true,
  active: true,
  unsupportedReason: null,
  isSupportedNetwork: true,
  account: null,
  login: 'ready',
  loginError: null,
  setLabsEnabled: noopAsync,
  setMode: noopAsync,
  connectDevice: noopAsync,
};

const portfolio = {
  balance: { currentBalances: [], mainTokenBalance: null },
  tokens: [
    { tokenId: 'ugnot', logo: '', name: 'Gno.land', balanceAmount: { value: '412.52334', denom: 'GNOT' }, tokenValue: { usdValue: 58.12, change24h: 0.72 } },
    { tokenId: 'uatone', logo: '', name: 'AtomOne', balanceAmount: { value: '0', denom: 'ATONE' }, tokenValue: { usdValue: 0, change24h: 0 } },
  ],
  portfolioValue: { totalUSDValue: 58.12, changeUSDValue: 0.42, changeRate: 0.72 },
  headline: { mode: 'usd', loading: false, unavailable: false },
  mainBalanceValue: '412.52334',
} as unknown as React.ComponentProps<typeof AiPortfolio>['portfolio'];

const answer = `GNOT is **$0.1409**, up 0.72% today.

- You hold 412.52334 GNOT
- That is worth about $58.12

| Range | Change |
| - | - |
| 24h | +0.72% |
| 7d | +2.10% |

See [Gno.land](https://gno.land) for more.`;

const meta: Meta = {
  title: 'pages/AiMode',
  decorators: [
    (Story): ReactElement => (
      <MemoryRouter>
        <AiContext value={context}>
          <Story />
        </AiContext>
      </MemoryRouter>
    ),
  ],
};
export default meta;

export const ModeButton: StoryObj = {
  render: () => (
    <div style={{ display: 'flex', gap: 12, padding: 20 }}>
      <AiModeButton />
      <AiContext value={{ ...context, active: false }}><AiModeButton /></AiContext>
      <AiContext value={{ ...context, active: false, unsupportedReason: 'Not available' }}><AiModeButton /></AiContext>
    </div>
  ),
};

export const Home: StoryObj = {
  render: () => (
    <AiLayout networkName='Mainnet'>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <AiPortfolio portfolio={portfolio} onClickHistory={noop} />
        <AiComposer value='' placeholder='Ask or tell Adena what to do' onChange={noop} onSend={noop} />
        <AiRow icon='chat' title='Continue your last chat' onClick={noop} />
        <AiRow icon='send' title='Send GNOT to g153...1231' description='You have 412.52334 GNOT · sent 6 times' onClick={noop} />
        <AiRow icon='swap' title='Swap GNOT on GnoSwap' description='You used GnoSwap recently' onClick={noop} />
        <AiRow icon='chart' title='GNOT is up 0.72% today' description='See the price and what you can do' onClick={noop} />
        <AiRow icon='deposit' title='ATONE and PHOTON are empty' description='Show a deposit address' onClick={noop} />
      </div>
    </AiLayout>
  ),
};

export const Chat: StoryObj = {
  render: () => (
    <AiLayout
      networkName='Mainnet'
      header={(
        <AiPageHeader title='GNOT price' onBack={noop}>
          <AiIconButton icon='history' label='History' onClick={noop} />
          <AiIconButton icon='plus' label='New chat' onClick={noop} />
        </AiPageHeader>
      )}
      footer={<AiComposer compact value='' placeholder='Ask a follow-up' answering canStop onChange={noop} onSend={noop} />}
    >
      <AiPriceCard
        price={0.14091}
        change24h={0.72}
        balance='412.52334'
        worth={58.12}
        onClickSwap={noop}
        onClickSend={noop}
        onClickScan={noop}
      />
      <AiMessages
        messages={[
          { kind: 'user', id: '1', text: 'GNOT is up 0.72% today. Check the price?' },
          { kind: 'assistant', id: '2', text: answer },
          { kind: 'proposal', id: '3', proposal: { status: 'invalid', reason: 'malformed' } },
        ]}
        renderProposal={(): null => null}
      />
    </AiLayout>
  ),
};

const OWNER = `g1${'q'.repeat(38)}`;
const now = 1_780_000_000_000;
const activityOf = (id: string, state: AiActivityState): AiActivity => ({
  id,
  proposalId: id,
  chainId: 'onyx-1',
  owner: OWNER,
  state,
  items: id === 'call'
    ? [{ kind: 'call', realm: 'gno.land/r/gnoswap/router', func: 'ExactInSwapRoute', amount: '' }]
    : [{ kind: 'send', to: OWNER, amount: '1500000ugnot' }],
  expiresAt: now,
  createdAt: now,
  updatedAt: now,
  hash: state === 'reviewing' || state === 'rejected' ? undefined : 'ab'.repeat(32),
});

const proposal = (messages: TransactionRequest['messages']): TransactionRequest => ({
  proposalId: 'p1', chainId: 'onyx-1', owner: OWNER, expiresAt: Date.now() + 300_000, messages,
});
const sendRequest = proposal([
  { type: '/bank.MsgSend', value: { from_address: OWNER, to_address: OWNER, amount: '1500000ugnot' } },
]);

export const Proposals: StoryObj = {
  render: () => (
    <AiLayout networkName='Mainnet'>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <AiProposalCard ready request={sendRequest} onReview={noopAsync} onOpenScanner={noop} />
        <AiProposalCard
          ready
          request={proposal([{
            type: '/vm.m_call',
            value: {
              caller: OWNER, pkg_path: 'gno.land/r/gnoswap/router', func: 'ExactInSwapRoute',
              args: ['ugnot', 'gno.land/r/gnoswap/gns', '1000000'], send: '1000000ugnot', max_deposit: '',
            },
          }])}
          activity={activityOf('call', 'submitted')}
          onReview={noopAsync}
          onOpenScanner={noop}
        />
      </div>
    </AiLayout>
  ),
};

export const Activity: StoryObj = {
  render: () => (
    <AiLayout networkName='Mainnet' header={<AiPageHeader title='History' onBack={noop} />}>
      <AiActivityList
        activities={[
          activityOf('1', 'reviewing'), activityOf('call', 'confirmed'), activityOf('2', 'failed'), activityOf('3', 'unknown'),
        ]}
        onOpenScanner={noop}
      />
    </AiLayout>
  ),
};

export const History: StoryObj = {
  render: () => (
    <AiLayout networkName='Mainnet' header={<AiPageHeader title='History' onBack={noop} />}>
      <AiRunLimits limits={{ unlimited: false, limit: 30, used: 12, remaining: 18, resetsAt: 0 }} />
      <div style={{ display: 'flex', gap: 4, marginTop: 14, alignItems: 'center' }}>
        <AiRow icon='chat' title='What is GnoSwap staking?' onClick={noop} />
        <AiIconButton icon='trash' label='Delete chat' onClick={noop} />
      </div>
      <div style={{ marginTop: 14 }}>
        <AiNotice tone='error' text='Can’t reach the AI service.' action={{ text: 'Try again', onClick: noop }} />
      </div>
    </AiLayout>
  ),
};

export const LabsPage: StoryObj = { render: () => <Labs /> };
