import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import { AiActivity, AiActivityState } from '@common/ai/ai-activity';
import { AiContext, AiContextProps } from '@common/provider/ai/ai-context';
import { AiActivityList } from '@components/pages/ai/ai-activity-list';
import { AiComposer } from '@components/pages/ai/ai-composer';
import { AiConsent } from '@components/pages/ai/ai-consent';
import { AiDepositCard } from '@components/pages/ai/ai-deposit-card';
import { AiIconButton, AiLayout, AiPageHeader } from '@components/pages/ai/ai-layout';
import { AiTurn } from '@components/pages/ai/ai-messages';
import { AiModeButton } from '@components/pages/ai/ai-mode-button';
import { AiNotice } from '@components/pages/ai/ai-notice';
import { AiPortfolio } from '@components/pages/ai/ai-portfolio';
import { AiPriceCard } from '@components/pages/ai/ai-price-card';
import { AiRow } from '@components/pages/ai/ai-row';
import { AiProposalCard } from '@components/pages/ai/ai-proposal-card';
import { AiResumeCard } from '@components/pages/ai/ai-resume-card';
import { AiComposerNote, AiOutOfRunsCard, AiRunLimits } from '@components/pages/ai/ai-run-limits';
import { AiThread } from '@components/pages/ai/ai-thread';
import { AiWorkingCard } from '@components/pages/ai/ai-working';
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
  consentRequired: false,
  unsupportedReason: null,
  isSupportedNetwork: true,
  account: null,
  login: 'ready',
  loginError: null,
  setLabsEnabled: noopAsync,
  setMode: noopAsync,
  giveConsent: noopAsync,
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

const limitsOf = (remaining: number) =>
  ({ unlimited: false, limit: 30, used: 30 - remaining, remaining, resetsAt: Date.UTC(2026, 11, 24) }) as const;

const column = (gap: number): React.CSSProperties => ({ display: 'flex', flexDirection: 'column', gap });

const Composer = ({ remaining = 18 }: { remaining?: number }): ReactElement => (
  <div style={column(6)}>
    <AiComposer value='' placeholder='Ask or tell Adena what to do' onChange={noop} onSend={noop} />
    <AiComposerNote limits={limitsOf(remaining)} />
  </div>
);

const chatHeader = (title: string): ReactElement => (
  <AiPageHeader title={title} onBack={noop}>
    <AiIconButton icon='history' label='History' onClick={noop} />
    <AiIconButton icon='plus' label='New chat' onClick={noop} />
  </AiPageHeader>
);

const noProposal = (): null => null;

const question = { kind: 'user', id: '1', text: 'GNOT is up 0.72% today. Check the price?' } as const;

export const Consent: StoryObj = { render: () => <AiConsent networkName='Mainnet' /> };

export const Home: StoryObj = {
  render: () => (
    <AiLayout networkName='Mainnet'>
      <div style={column(12)}>
        <AiPortfolio portfolio={portfolio} onClickHistory={noop} />
        <Composer />
        <div style={column(6)}>
          <AiRow icon='send' title='Send GNOT to g153...1231' description='You have 412.52334 GNOT · sent 6 times' onClick={noop} />
          <AiRow icon='cart' title='Buy GNOT' description='See where you can get it' onClick={noop} />
          <AiRow icon='app' title='Open GnoSwap' description='Trade on Gno.land' onClick={noop} />
          <AiRow icon='help' title='What can you do?' description='See what Adena AI can help with' onClick={noop} />
          <AiRow icon='chart' title='GNOT is up 0.72% today' description='See the price and what you can do' onClick={noop} />
          <AiRow icon='deposit' title='ATONE and PHOTON are empty' description='Show a deposit address in chat' onClick={noop} />
        </div>
      </div>
    </AiLayout>
  ),
};

export const HomeResume: StoryObj = {
  render: () => (
    <AiLayout networkName='Mainnet'>
      <div style={column(12)}>
        <AiPortfolio portfolio={portfolio} onClickHistory={noop} />
        <AiResumeCard state='Working' request='Send 100 GNOT to g153...1231 before the end of the day' onResume={noop} onDismiss={noop} />
        <Composer remaining={4} />
        <AiRow icon='chart' title='GNOT is up 0.72% today' description='See the price and what you can do' onClick={noop} />
      </div>
    </AiLayout>
  ),
};

export const HomeOutOfRequests: StoryObj = {
  render: () => (
    <AiLayout networkName='Mainnet'>
      <div style={column(12)}>
        <AiPortfolio portfolio={portfolio} onClickHistory={noop} />
        <AiOutOfRunsCard limits={limitsOf(0)} onClickWallet={noop} />
      </div>
    </AiLayout>
  ),
};

export const Chat: StoryObj = {
  render: () => (
    <AiLayout
      networkName='Mainnet'
      header={chatHeader('GNOT price')}
      footer={<AiComposer compact value='' placeholder='Ask a follow-up' onChange={noop} onSend={noop} />}
    >
      <div style={column(10)}>
        <AiTurn messages={[question]} renderProposal={noProposal} />
        <AiPriceCard
          price={0.14091}
          change24h={0.72}
          balance='412.52334'
          worth={58.12}
          onClickSwap={noop}
          onClickSend={noop}
          onClickScan={noop}
        />
        <AiTurn
          renderProposal={noProposal}
          messages={[
            { kind: 'assistant', id: '2', text: answer },
            { kind: 'proposal', id: '3', proposal: { status: 'invalid', reason: 'malformed' } },
          ]}
        />
      </div>
    </AiLayout>
  ),
};

export const ChatWorking: StoryObj = {
  render: () => (
    <AiLayout
      networkName='Mainnet'
      header={chatHeader('GNOT price')}
      footer={<AiComposer compact value='' placeholder='Adena is working...' answering canStop onChange={noop} onSend={noop} />}
    >
      <div style={column(10)}>
        <AiTurn messages={[question]} renderProposal={noProposal} />
        <AiWorkingCard reconnecting={false} />
      </div>
    </AiLayout>
  ),
};

export const ChatDeposit: StoryObj = {
  render: () => (
    <AiLayout
      networkName='Mainnet'
      header={chatHeader('Deposit GNOT')}
      footer={<AiComposer compact value='' placeholder='Ask a follow-up' onChange={noop} onSend={noop} />}
    >
      <div style={column(10)}>
        <AiTurn messages={[{ kind: 'user', id: '1', text: 'I want to deposit GNOT' }]} renderProposal={noProposal} />
        <AiDepositCard
          accountName='Account 7'
          address='g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5'
          chainName='Gno.land Mainnet'
          symbols={['GNOT']}
        />
      </div>
    </AiLayout>
  ),
};

export const ChatLongAnswer: StoryObj = {
  render: () => (
    <AiThread
      networkName='Mainnet'
      header={chatHeader('GNOT price')}
      footer={<AiComposer compact value='' placeholder='Ask a follow-up' onChange={noop} onSend={noop} />}
      turns={[1, 2, 3].map(id => (
        <AiTurn
          key={id}
          renderProposal={noProposal}
          messages={[
            { ...question, text: `Question ${id}` },
            { kind: 'assistant', id: '2', text: `${answer}\n\n${answer}` },
          ]}
        />
      ))}
    />
  ),
};

export const ChatFollowUp: StoryObj = {
  render: () => (
    <AiThread
      networkName='Mainnet'
      header={chatHeader('GNOT price')}
      footer={<AiComposer compact value='' placeholder='Adena is working...' answering canStop onChange={noop} onSend={noop} />}
      turns={[
        <AiTurn key='1' messages={[question, { kind: 'assistant', id: '2', text: answer }]} renderProposal={noProposal} />,
        <AiTurn key='2' messages={[{ ...question, text: 'Now swap 50 GNOT for GNS on GnoSwap' }]} renderProposal={noProposal} />,
      ]}
    >
      <AiWorkingCard reconnecting={false} />
    </AiThread>
  ),
};

const FRIEND = `g1${'p'.repeat(38)}`;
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
  { type: '/bank.MsgSend', value: { from_address: OWNER, to_address: FRIEND, amount: '1500000ugnot' } },
]);

const known = { address: FRIEND, sentCount: 6, complete: true, lookAlike: null };

const ProposalStory = (
  { recipients = [known], ...props }: Partial<React.ComponentProps<typeof AiProposalCard>>,
): ReactElement => (
  <AiThread
    networkName='Mainnet'
    header={chatHeader('Send GNOT')}
    footer={<AiComposer compact value='' placeholder='Ask a follow-up' onChange={noop} onSend={noop} />}
    turns={[
      <React.Fragment key='1'>
        <AiTurn messages={[{ ...question, text: 'Send 1.5 GNOT to g1pp...pppp' }]} renderProposal={noProposal} />
        <AiProposalCard
          ready
          request={sendRequest}
          recipients={recipients}
          onReview={noopAsync}
          onOpenScanner={noop}
          onAskAgain={noop}
          onEdit={noop}
          {...props}
        />
      </React.Fragment>,
    ]}
  />
);

export const ProposalReady: StoryObj = { render: () => <ProposalStory /> };
export const ProposalNewAddress: StoryObj = {
  render: () => <ProposalStory recipients={[{ ...known, sentCount: 0, lookAlike: OWNER }]} />,
};
export const ProposalCall: StoryObj = {
  render: () => (
    <ProposalStory
      recipients={[]}
      request={proposal([{
        type: '/vm.m_call',
        value: {
          caller: OWNER, pkg_path: 'gno.land/r/gnoswap/router', func: 'ExactInSwapRoute',
          args: ['ugnot', 'gno.land/r/gnoswap/gns', '1000000'], send: '1000000ugnot', max_deposit: '',
        },
      }])}
    />
  ),
};
export const ProposalStorageDeposit: StoryObj = {
  render: () => (
    <ProposalStory
      recipients={[]}
      request={{
        ...proposal([{
          type: '/vm.m_call',
          value: {
            caller: OWNER, pkg_path: 'gno.land/r/gnoswap/dca', func: 'CreateOrder',
            args: ['ugnot', 'gno.land/r/gnoswap/gns', '1000000'], send: '1000000ugnot', max_deposit: '',
          },
        }]),
        storageDeposit: { grossUgnot: '1250000' },
      }}
    />
  ),
};
export const ProposalNeedsUpdate: StoryObj = {
  render: () => (
    <AiTurn
      messages={[{ kind: 'proposal', id: '1', proposal: { status: 'invalid', reason: 'unsupported_version' } }]}
      renderProposal={noProposal}
    />
  ),
};
export const ProposalExpired: StoryObj = {
  render: () => <ProposalStory request={{ ...sendRequest, expiresAt: 1 }} />,
};
export const ProposalSubmitted: StoryObj = { render: () => <ProposalStory activity={activityOf('1', 'submitted')} /> };
export const ProposalConfirmed: StoryObj = { render: () => <ProposalStory activity={activityOf('1', 'confirmed')} /> };
export const ProposalFailed: StoryObj = { render: () => <ProposalStory activity={activityOf('1', 'failed')} /> };
export const ProposalUnknown: StoryObj = { render: () => <ProposalStory activity={activityOf('1', 'unknown')} /> };

export const Activity: StoryObj = {
  render: () => (
    <AiLayout networkName='Mainnet' header={<AiPageHeader title='History' onBack={noop} />}>
      <div style={column(6)}>
        <AiActivityList
          activities={[
            activityOf('1', 'reviewing'), activityOf('call', 'confirmed'), activityOf('2', 'failed'), activityOf('3', 'unknown'),
          ]}
          onOpenScanner={noop}
        />
        <AiRow icon='send' title='Send 100 GNOT' tag='AI' description='To g153...1231 · 14:14' onClick={noop} />
        <AiRow icon='deposit' title='Receive 250 GNOT' description='From g1u7...4c2d · 11:02' onClick={noop} />
      </div>
    </AiLayout>
  ),
};

export const History: StoryObj = {
  render: () => (
    <AiLayout networkName='Mainnet' header={<AiPageHeader title='History' onBack={noop} />}>
      <div style={column(6)}>
        <AiRunLimits limits={limitsOf(18)} />
        <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
          <AiRow icon='chat' title='What is GnoSwap staking?' onClick={noop} />
          <AiIconButton icon='trash' label='Delete chat' onClick={noop} />
        </div>
        <AiNotice tone='error' text='Can’t reach the AI service.' action={{ text: 'Try again', onClick: noop }} />
        <AiNotice text='Sign in with your Ledger to use AI mode. No transaction is sent.' action={{ text: 'Sign in with Ledger', onClick: noop }} />
      </div>
    </AiLayout>
  ),
};

export const LabsPage: StoryObj = { render: () => <Labs /> };
