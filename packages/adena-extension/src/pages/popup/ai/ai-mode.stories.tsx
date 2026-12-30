import type { AnswerCard, ProgressStep, TransactionRequest } from '@adena-wallet/ai-sdk';
import { AiActivity, AiActivityState } from '@common/ai/ai-activity';
import type { RecipientCheck } from '@common/ai/recipient-check';
import { ROUTER_ADDRESS } from '@common/ai/schedule-swap';
import { AiContext, AiContextProps } from '@common/provider/ai/ai-context';
import { AiActivityList } from '@components/pages/ai/ai-activity-list';
import { AiComposer } from '@components/pages/ai/ai-composer';
import { AiConsent } from '@components/pages/ai/ai-consent';
import { AiDepositCard } from '@components/pages/ai/ai-deposit-card';
import { AiIconButton, AiLayout, AiPageHeader } from '@components/pages/ai/ai-layout';
import { AiTurn } from '@components/pages/ai/ai-messages';
import { AiModeButton } from '@components/pages/ai/ai-mode-button';
import { AiMarkdown } from '@components/pages/ai/ai-markdown';
import { AiNextList } from '@components/pages/ai/ai-next-actions';
import { AiNotice } from '@components/pages/ai/ai-notice';
import { AiPortfolio } from '@components/pages/ai/ai-portfolio';
import { AiPriceCard } from '@components/pages/ai/ai-price-card';
import { AiRow } from '@components/pages/ai/ai-row';
import { AiButton } from '@components/pages/ai/ai-button';
import { AiAnswerCard } from '@components/pages/ai/cards';
import { AiShortfallCard } from '@components/pages/ai/cards/ai-balance-card';
import { CardChip } from '@components/pages/ai/cards/card-parts';
import { AiEstimate, AiProposalCard } from '@components/pages/ai/ai-proposal-card';
import { AiInputRequestCard } from '@components/pages/ai/cards/ai-input-request-card';
import { AiRealmsCard, RealmCardWallet } from '@components/pages/ai/cards/ai-realms-card';
import { AiSavedAddressContext } from '@components/pages/ai/ai-saved-address';
import { AiResumeCard } from '@components/pages/ai/ai-resume-card';
import { AiComposerNote, AiOutOfRunsCard, AiRunLimits } from '@components/pages/ai/ai-run-limits';
import { AiThread } from '@components/pages/ai/ai-thread';
import { AiDonePanel } from '@components/pages/ai/ai-transaction-done';
import { AiResultPanel } from '@components/pages/ai/ai-transaction-result';
import { AiSendMaxButton } from '@components/pages/ai/ai-send-max';
import { AiApproveButtons, AiReviewPanel } from '@components/pages/ai/ai-transaction-review';
import { AiStoppedPanel } from '@components/pages/ai/ai-transaction-stopped';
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
  sendTransaction: noopAsync,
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
  ({
    unlimited: false, period: 'week', limit: 30, used: 30 - remaining, remaining, resetsAt: Date.UTC(2027, 0, 4),
  }) as const;

const column = (gap: number): React.CSSProperties => ({ display: 'flex', flexDirection: 'column', gap });

const Composer = ({ remaining = 18 }: { remaining?: number }): ReactElement => (
  <div style={column(6)}>
    <AiComposer value='' placeholder='Ask or tell Adena what to do' onChange={noop} onSend={noop} onOpenPage={noop} />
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
const noCard = (): null => null;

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
      footer={<AiComposer compact value='' placeholder='Ask a follow-up' onChange={noop} onSend={noop} onOpenPage={noop} />}
    >
      <div style={column(10)}>
        <AiTurn messages={[question]} renderProposal={noProposal} renderCard={noCard} />
        <AiPriceCard
          price={0.14091}
          change24h={0.72}
          balance='412.52334'
          worth={58.12}
          onClickSwap={noop}
          onClickBuy={noop}
          onClickSend={noop}
          onClickScan={noop}
        />
        <AiTurn
          renderProposal={noProposal} renderCard={noCard}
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
      footer={<AiComposer compact value='' placeholder='Adena is working...' answering canStop onChange={noop} onSend={noop} onOpenPage={noop} />}
    >
      <div style={column(10)}>
        <AiTurn messages={[question]} renderProposal={noProposal} renderCard={noCard} />
        <AiWorkingCard reconnecting={false} />
      </div>
    </AiLayout>
  ),
};

const WorkingStory = ({ steps }: { steps: ProgressStep[] }): ReactElement => (
  <AiThread
    networkName='Mainnet'
    header={chatHeader('Send GNOT')}
    footer={<AiComposer compact value='' placeholder='Adena is working...' answering canStop onChange={noop} onSend={noop} onOpenPage={noop} />}
    turns={[<AiTurn key='1' messages={[question]} renderProposal={noProposal} renderCard={noCard} />]}
  >
    <AiWorkingCard reconnecting={false} steps={steps} />
  </AiThread>
);
const stepsOf = (...statuses: ProgressStep['status'][]): ProgressStep[] =>
  ['Understood your request', 'Looking up data', 'Verifying the transaction']
    .map((title, index) => ({ id: title, title, status: statuses[index] }));

export const ProgressActive: StoryObj = { render: () => <WorkingStory steps={stepsOf('done', 'active', 'pending')} /> };
export const ProgressFailed: StoryObj = { render: () => <WorkingStory steps={stepsOf('done', 'done', 'failed')} /> };
export const ProgressSkipped: StoryObj = { render: () => <WorkingStory steps={stepsOf('done', 'done', 'skipped')} /> };

const CardStory = ({ text, card, chainId = 'gnoland-1' }: { text: string; card: AnswerCard; chainId?: string }): ReactElement => (
  <AiThread
    networkName='Mainnet'
    header={chatHeader(text)}
    footer={<AiComposer compact value='' placeholder='Ask a follow-up' onChange={noop} onSend={noop} onOpenPage={noop} />}
    turns={[
      <AiTurn
        key='1'
        messages={[{ ...question, text }, { kind: 'card', id: '2', card }, { kind: 'assistant', id: '3', text: 'Here is what I found.' }]}
        renderProposal={noProposal}
        renderCard={(value, held): ReactElement => (
            <AiAnswerCard card={value} answer={held} chainId={chainId} latest canAsk onAsk={noop} onOpenLink={noop} />
          )}
      />,
    ]}
  />
);
const price = {
  kind: 'token_price', asset: 'gno-land', symbol: 'GNOT', currency: 'USD', price: '0.0336', priceAt: 1_798_000_000_000,
  change24hPercent: -6.75, stale: false, provider: 'CMC', sourceChain: 'gnoland-1',
} as const;

export const CardBalance: StoryObj = {
  render: () => (
    <CardStory
      text='Send 5 GNOT'
      card={{ kind: 'insufficient_balance', requiredUgnot: '5000000', availableUgnot: '1200000', shortfallUgnot: '3800000' }}
    />
  ),
};
export const CardPrice: StoryObj = { render: () => <CardStory text='GNOT price?' card={price} chainId='onyx-1' /> };
export const CardPriceToken: StoryObj = {
  render: () => (
    <CardStory
      text='GNS price?'
      card={{
        ...price, asset: 'gno.land/r/gnoswap/gns.GNS', symbol: 'GNS', price: '0.00000012345', priceAt: null,
        change24hPercent: null, stale: true, provider: 'GnoSwap',
      }}
    />
  ),
};
export const CardExchanges: StoryObj = {
  render: () => (
    <CardStory
      text='Where can I buy GNOT?'
      chainId='onyx-1'
      card={{
        kind: 'exchanges',
        sourceChain: 'gnoland-1',
        items: [
          { name: 'KuCoin', url: 'https://www.kucoin.com/trade/GNOT-USDT', pair: 'GNOT / USDT' },
          { name: 'Kraken', url: 'https://www.kraken.com/buy/gnot', pair: 'GNOT / USD' },
          { name: 'MEXC', url: 'https://www.mexc.com/exchange/GNOT_USDT' },
          { name: 'GnoSwap', url: 'https://gnoswap.io/', pair: 'Swap on Gno.land' },
        ],
      }}
    />
  ),
};
export const CardAlternatives: StoryObj = {
  render: () => (
    <AiThread
      networkName='Mainnet'
      header={chatHeader('Bridge')}
      footer={<AiComposer compact value='' placeholder='Ask a follow-up' onChange={noop} onSend={noop} onOpenPage={noop} />}
      turns={[
        <AiTurn
          key='1'
          messages={[
            { kind: 'user', id: '1', text: 'Bridge my ETH to Gno.land' },
            { kind: 'assistant', id: '3', text: 'I can\u2019t bridge from Ethereum yet. Here is the closest I can do.' },
            {
              kind: 'card', id: '2',
              card: { kind: 'alternatives', items: ['exchanges', 'deposit_address', 'capabilities'] },
            },
          ]}
          renderProposal={noProposal}
          renderCard={(value): ReactElement => (
            <AiAnswerCard card={value} chainId='onyx-1' latest canAsk onAsk={noop} onOpenLink={noop} />
          )}
        />,
      ]}
    />
  ),
};
export const CardRealms: StoryObj = {
  render: () => (
    <CardStory
      text='Open the router'
      card={{
        kind: 'realms',
        items: [{ path: 'gno.land/r/gnoswap/router', app: 'GnoSwap' }, { path: 'gno.land/r/demo/a_rather_long/path/of/a/router', app: null }],
        notFound: ['gno.land/r/demo/missing'],
      }}
    />
  ),
};

export const ChatDeposit: StoryObj = {
  render: () => (
    <AiLayout
      networkName='Mainnet'
      header={chatHeader('Deposit GNOT')}
      footer={<AiComposer compact value='' placeholder='Ask a follow-up' onChange={noop} onSend={noop} onOpenPage={noop} />}
    >
      <div style={column(10)}>
        <AiTurn messages={[{ kind: 'user', id: '1', text: 'I want to deposit GNOT' }]} renderProposal={noProposal} renderCard={noCard} />
        <AiDepositCard
          accountName='Account 7'
          address='g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5'
          chainName='Gno.land Mainnet'
          symbols={['GNOT']}
        />
        <CardChip>Where can I buy GNOT?</CardChip>
      </div>
    </AiLayout>
  ),
};

export const ChatLongAnswer: StoryObj = {
  render: () => (
    <AiThread
      networkName='Mainnet'
      header={chatHeader('GNOT price')}
      footer={<AiComposer compact value='' placeholder='Ask a follow-up' onChange={noop} onSend={noop} onOpenPage={noop} />}
      turns={[1, 2, 3].map(id => (
        <AiTurn
          key={id}
          renderProposal={noProposal} renderCard={noCard}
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
      footer={<AiComposer compact value='' placeholder='Adena is working...' answering canStop onChange={noop} onSend={noop} onOpenPage={noop} />}
      turns={[
        <AiTurn key='1' messages={[question, { kind: 'assistant', id: '2', text: answer }]} renderProposal={noProposal} renderCard={noCard} />,
        <AiTurn key='2' messages={[{ ...question, text: 'Now swap 50 GNOT for GNS on GnoSwap' }]} renderProposal={noProposal} renderCard={noCard} />,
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

const transactionResult = {
  result: {
    success: true, height: 2_083_041, time: '2026-12-24T06:12:10Z', gasUsed: '139294573', gasWanted: '153223785', fee: '153224ugnot',
    storageUgnot: '700', failure: null,
    changes: [{ asset: 'ugnot', amount: '-5000000' }, { asset: 'gno.land/r/gnoswap/gns.GNS', amount: '19216838' }],
  },
  loading: false,
  retry: noop,
  formatAsset: (asset: string, amount: string): string =>
    `${Number(amount) / 1_000_000} ${asset === 'ugnot' ? 'GNOT' : 'GNS'}`,
};

const reviewFee = { fee: { gasWanted: 1_000_000, gasFee: 12_000, rpcUrl: 'https://rpc' }, loading: false, storageDeposit: 0, storageRefund: 0, error: null, simulationPassed: true };

const estimate: AiEstimate = {
  ...reviewFee, balance: 412_523_340, usesDevice: false, gnotPrice: 0.1409,
};

interface ProposalStoryProps extends Partial<React.ComponentProps<typeof AiProposalCard>> {
  estimateOf?: AiEstimate;
  title?: string;
  text?: string;
  placeholder?: string;
  /** Follows everything that answers the question. */
  next?: React.ReactNode;
}

const ProposalStory = ({
  recipients = [known], estimateOf = estimate, title = 'Send GNOT', text = 'Send 1.5 GNOT to g1pp...pppp',
  placeholder = 'Change the amount or address', next, ...props
}: ProposalStoryProps): ReactElement => (
  <AiThread
    networkName='Mainnet'
    header={chatHeader(title)}
    footer={<AiComposer compact value='' placeholder={placeholder} onChange={noop} onSend={noop} onOpenPage={noop} />}
    turns={[
      <React.Fragment key='1'>
        <AiTurn messages={[{ ...question, text }]} renderProposal={noProposal} renderCard={noCard} />
        <AiProposalCard
          ready
          latest
          request={sendRequest}
          recipients={recipients}
          onSend={noopAsync}
          renderEstimate={(run, render): ReactElement => render(run ? estimateOf : null, noop)}
          renderReview={({ estimate: _, ...review }): ReactElement => (
            <AiApproveButtons {...review} fee={estimateOf.fee} usesDevice={false} />
          )}
          renderConfirmed={(): ReactElement => <DoneStory />}
          renderResult={({ hash = '' }): ReactElement => <AiResultPanel hash={hash} {...transactionResult} />}
          onOpenScanner={noop}
          onAskAgain={noop}
          onCheckAgain={async (): Promise<string | null> => null}
          onEdit={noop}
          {...props}
        />
      </React.Fragment>,
    ]}
  >
    {next}
  </AiThread>
);

const DoneStory = (): ReactElement => (
  <AiDonePanel
    request={{ messages: [{ type: '/bank.MsgSend', value: { from_address: OWNER, to_address: PAYEE, amount: '100000000ugnot' } }] }}
    blockHeight={4_182_341}
    details={<AiResultPanel hash='ab' {...transactionResult} />}
    balance={312_522_340}
    onOpenScanner={noop}
    onAskAgain={noop}
  />
);

export const ProposalReady: StoryObj = { render: () => <ProposalStory /> };
const reviewPanel = (props: Partial<React.ComponentProps<typeof AiReviewPanel>>): ReactElement => (
  <AiReviewPanel sending={false} onApprove={noop} onCancel={noop} {...reviewFee} usesDevice={false} {...props} />
);
export const ProposalReview: StoryObj = {
  render: () => (
    <div style={column(24)}>
      <div style={column(10)}>{reviewPanel({ storageDeposit: 1_250_000 })}</div>
      <div style={column(10)}>{reviewPanel({ fee: null, loading: true })}</div>
      <div style={column(10)}>{reviewPanel({ fee: null, error: 'Not enough GNOT for the amount and the network fee.' })}</div>
      <div style={column(10)}>{reviewPanel({ sending: true })}</div>
      <div style={column(10)}>{reviewPanel({ sending: true, usesDevice: true })}</div>
    </div>
  ),
};
const verification = { checkedAt: 1, blockHeight: 2477839, gasUsed: 1236842 };
export const ProposalVerified: StoryObj = { render: () => <ProposalStory display={{ verification }} /> };
export const ProposalVerifiedNewAddress: StoryObj = {
  render: () => <ProposalStory display={{ verification }} recipients={[{ ...known, sentCount: 0, lookAlike: null }]} />,
};
export const ProposalNewAddress: StoryObj = {
  render: () => <ProposalStory recipients={[{ ...known, sentCount: 0, lookAlike: OWNER }]} />,
};
export const ProposalCall: StoryObj = {
  render: () => (
    <ProposalStory
      display={{ verification, estimatedOutput: { token: 'gno.land/r/gnoswap/gns.GNS', amount: '1250000', decimals: 6 } }}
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
      renderProposal={noProposal} renderCard={noCard}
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
        <AiRow icon='chat' title='GNOT price' description='Viewed · no action taken' onClick={noop} />
        <AiRow icon='chat' title='Send 100 GNOT to g153...1231' description='Sent · confirmed 2:14 PM' success onClick={noop} />
        <AiNotice tone='error' text='Can’t reach the AI service.' action={{ text: 'Try again', onClick: noop }} />
        <AiNotice text='Sign in with your Ledger to use AI mode. No transaction is sent.' action={{ text: 'Sign in with Ledger', onClick: noop }} />
      </div>
    </AiLayout>
  ),
};

export const LabsPage: StoryObj = { render: () => <Labs /> };

const PAYEE = `g153${'q'.repeat(32)}1231`;
const PAYEE_TEXT = 'Send 100 GNOT to g153...1231';

export const ProposalReadyToSend: StoryObj = {
  render: () => (
    <ProposalStory
      text={PAYEE_TEXT}
      display={{ verification: { ...verification, blockHeight: 4_182_330 } }}
      request={proposal([{ type: '/bank.MsgSend', value: { from_address: OWNER, to_address: PAYEE, amount: '100000000ugnot' } }])}
      recipients={[{ ...known, address: PAYEE }]}
      estimateOf={{ ...estimate, fee: { gasWanted: 1_000_000, gasFee: 1_000, rpcUrl: 'https://rpc' } }}
    />
  ),
};

const GNS = 'gno.land/r/gnoswap/gns.GNS';
const swapToken = (path: string, symbol: string): { path: string; symbol: string; decimals: number } =>
  ({ path, symbol, decimals: 6 });
export const ProposalSwap: StoryObj = {
  render: () => (
    <ProposalStory
      title='Swap on GnoSwap'
      text='Swap 100 GNOT for GNS on GnoSwap'
      placeholder='Change the amount or token'
      recipients={[]}
      tokens={(path): { symbol: string; decimals: number } => ({ symbol: path === GNS ? 'GNS' : 'GNOT', decimals: 6 })}
      realmUses={(): { count: number; complete: boolean } => ({ count: 14, complete: true })}
      display={{
        verification: { ...verification, blockHeight: 4_182_352 },
        estimatedOutput: { token: GNS, amount: '48250000', decimals: 6 },
        calls: [{
          app: 'GnoSwap',
          args: [
            { name: 'outputToken', role: null, token: null },
            { name: 'amountIn', role: 'pay', token: swapToken('ugnot', 'GNOT') },
            { name: 'amountOutMin', role: 'receive_min', token: swapToken(GNS, 'GNS') },
          ],
        }],
      }}
      request={proposal([{
        type: '/vm.m_call',
        value: {
          caller: OWNER, pkg_path: 'gno.land/r/gnoswap/router', func: 'SwapRoute',
          args: [GNS, '100000000', '47760000'], send: '100000000ugnot', max_deposit: '',
        },
      }])}
    />
  ),
};

export const ProposalDone: StoryObj = {
  render: () => (
    <ProposalStory
      text={PAYEE_TEXT}
      placeholder='Ask a follow-up'
      activity={activityOf('1', 'confirmed')}
      next={(
        <>
          <AiMarkdown text='100 GNOT was sent to g153...1231.' />
          <AiNextList
            items={[
              { key: 'contact', icon: 'send', title: 'Save g153...1231 as a contact', description: 'You have sent there 7 times', onClick: noop },
              { key: 'assets', icon: 'chart', title: 'What do I have?', description: 'See your balances', onClick: noop },
            ]}
          />
        </>
      )}
    />
  ),
};

const ShortfallStory = ({ problem }: { problem?: string }): ReactElement => (
  <AiThread
    networkName='Mainnet'
    header={chatHeader('Send GNOT')}
    footer={<AiComposer compact value='' placeholder='Change the amount' onChange={noop} onSend={noop} onOpenPage={noop} />}
    turns={[
      <React.Fragment key='1'>
        <AiTurn messages={[{ ...question, text: 'Send 500 GNOT to g153...1231' }]} renderProposal={noProposal} renderCard={noCard} />
        <AiAnswerCard
          card={{
            kind: 'balance_shortfall', recipient: PAYEE, asset: swapToken('ugnot', 'GNOT'),
            required: '500000000', available: '412523340', shortfall: '87476660', reason: 'amount',
          }}
          chainId='gnoland-1'
          latest
          canAsk
          onAsk={noop}
          onOpenLink={noop}
          recipientOf={(): RecipientCheck => ({ ...known, address: PAYEE })}
          renderSendMax={(): ReactElement => <AiSendMaxButton problem={problem} onClick={noop} />}
        />
      </React.Fragment>,
    ]}
  />
);

export const CardShortfall: StoryObj = {
  render: () => <ShortfallStory />,
};

export const CardShortfallNothingLeft: StoryObj = {
  render: () => <ShortfallStory problem='Nothing is left to send after the network fee.' />,
};

const RunStory = ({ text, steps, understood, title = 'Send GNOT' }: {
  title?: string;
  text: string;
  steps: ProgressStep[];
  understood?: string;
}): ReactElement => (
  <AiThread
    networkName='Mainnet'
    header={chatHeader(title)}
    footer={<AiComposer compact value='' placeholder='Adena is working...' answering canStop onChange={noop} onSend={noop} onOpenPage={noop} />}
    turns={[<AiTurn key='1' messages={[{ ...question, text }]} renderProposal={noProposal} renderCard={noCard} />]}
  >
    <AiWorkingCard reconnecting={false} steps={steps} understood={understood} canEdit onEdit={noop} />
  </AiThread>
);
const run = (...steps: [ProgressStep['status'], string, string?][]): ProgressStep[] =>
  steps.map(([status, title, detail]) => ({ id: title, title, status, detail }));

export const ProgressSearching: StoryObj = {
  render: () => (
    <RunStory
      text={PAYEE_TEXT}
      understood='send 100 GNOT to g153...1231'
      steps={run(
        ['active', 'Searching your history', 'Looking for g153...1231 in past transfers'],
        ['pending', 'Check balance and fee'],
        ['pending', 'Verify on-chain'],
      )}
    />
  ),
};
export const ProgressVerifying: StoryObj = {
  render: () => (
    <RunStory
      text={PAYEE_TEXT}
      understood='send 100 GNOT to g153...1231'
      steps={run(
        ['done', 'Found g153...1231', 'You sent there 6 times · last on Dec 18'],
        ['done', 'Balance and fee checked', '412.52334 GNOT available · fee 0.001 GNOT'],
        ['active', 'Verifying on-chain', 'Simulating the transfer at block 4,182,330'],
      )}
    />
  ),
};
export const ProgressRealm: StoryObj = {
  render: () => (
    <RunStory
      title='Swap on GnoSwap'
      text='Swap 100 GNOT for GNS on GnoSwap'
      steps={run(
        ['done', 'Matched GnoSwap', 'You used it 14 times from this account'],
        ['active', 'Verifying realm path on-chain', 'gno.land/r/gnoswap/router'],
        ['pending', 'Simulate the swap'],
      )}
    />
  ),
};

const cardContext = {
  chainId: 'onyx-1',
  latest: true,
  canAsk: true,
  onAsk: noop,
  onDeposit: noop,
  onOpenLink: noop,
};

const WalletTurn = ({ title, placeholder = 'Ask a follow-up', messages, renderCard }: {
  title: string;
  placeholder?: string;
  messages: React.ComponentProps<typeof AiTurn>['messages'];
  renderCard: React.ComponentProps<typeof AiTurn>['renderCard'];
}): ReactElement => (
  <AiThread
    networkName='Mainnet'
    header={chatHeader(title)}
    footer={<AiComposer compact value='' placeholder={placeholder} onChange={noop} onSend={noop} onOpenPage={noop} />}
    turns={[<AiTurn key='1' messages={messages} renderProposal={noProposal} renderCard={renderCard} />]}
  />
);

const ROUTER = 'gno.land/r/gnoswap/v1/router';
const realmWallet: RealmCardWallet = {
  networkName: 'Mainnet',
  usageOf: paths => (paths.includes(ROUTER)
    ? { count: 14, complete: true, never: false }
    : { count: 0, complete: true, never: true }),
  onOpenScanner: noop,
};

const RealmStory = ({ title, text, card, answer: reply, placeholder }: {
  title: string;
  text: string;
  card: Extract<AnswerCard, { kind: 'realms' }>;
  answer?: string;
  placeholder?: string;
}): ReactElement => (
  <WalletTurn
    title={title}
    placeholder={placeholder}
    messages={[
      { kind: 'user', id: '1', text },
      { kind: 'card', id: '2', card },
      ...(reply ? [{ kind: 'assistant', id: '3', text: reply } as const] : []),
    ]}
    renderCard={(_, held): ReactElement => (
      <AiRealmsCard {...cardContext} card={card} answer={held} question={text} wallet={realmWallet} />
    )}
  />
);

export const RealmInfo: StoryObj = {
  render: () => (
    <RealmStory
      title='Swap router'
      text='What is the swap router?'
      answer='**GnoSwap router.** It swaps tokens through the pools of GnoSwap.'
      card={{
        kind: 'realms',
        purpose: 'info',
        items: [{ path: ROUTER, app: 'GnoSwap', status: 'verified' }],
        notFound: [],
        links: { website: 'https://gnoswap.io', docs: 'https://docs.gnoswap.io' },
        next: [{ title: 'Swap GNOT for GNS', reason: 'Uses this router', prompt: 'Swap 50 GNOT for GNS' }],
      }}
    />
  ),
};

export const RealmChoose: StoryObj = {
  render: () => (
    <RealmStory
      title='Find a realm'
      text='Open the gnoswap realm'
      placeholder='Paste a realm path'
      card={{
        kind: 'realms',
        purpose: 'choose',
        items: [
          { path: ROUTER, app: 'GnoSwap', status: 'verified' },
          { path: 'gno.land/r/gnoswap/v1/pool', app: 'GnoSwap', status: 'verified' },
          { path: 'gno.land/r/gnoswapp/v1/router', app: null, status: 'look_alike' },
        ],
        notFound: [],
      }}
    />
  ),
};

export const RealmNotFound: StoryObj = {
  render: () => (
    <RealmStory
      title='Find a realm'
      text='Open gno.land/r/gnoswap/v1/routerr'
      placeholder='Paste a realm path'
      card={{
        kind: 'realms',
        purpose: 'not_found',
        items: [
          { path: ROUTER, app: 'GnoSwap', status: 'verified' },
          { path: 'gno.land/r/gnoswap/v1/pool', app: null, status: null },
        ],
        notFound: ['gno.land/r/gnoswap/v1/routerr'],
      }}
    />
  ),
};

const PAID = 'g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj';
const RecipientStory = ({ knownAmount, fee }: {
  knownAmount?: { value: string; unit: string };
  fee?: string;
}): ReactElement => {
  const card: Extract<AnswerCard, { kind: 'input_request' }> = {
    knownAmount,
    kind: 'input_request',
    question: 'Which address is Jin?',
    request: 'Send 50 GNOT',
    fields: [{ type: 'address', label: 'Recipient', unit: null, options: [], name: 'Jin' }],
  };
  return (
    <AiSavedAddressContext value={[]}>
      <WalletTurn
        title='Send GNOT'
        placeholder='Ask a follow-up'
        messages={[{ kind: 'user', id: '1', text: 'Send 50 GNOT to Jin' }, { kind: 'card', id: '2', card }]}
        renderCard={(): ReactElement => (
          <AiInputRequestCard
            {...cardContext}
            fee={fee}
            card={card}
            question='Send 50 GNOT to Jin'
            wallet={{
              complete: true,
              savedRead: true,
              recent: [
                { address: PAID, count: 6, lastAt: Date.UTC(2026, 11, 18, 12), height: null },
                { address: FRIEND, count: 1, lastAt: Date.UTC(2026, 11, 2, 12), height: null },
              ],
            }}
          />
        )}
      />
    </AiSavedAddressContext>
  );
};
export const RecentRecipients: StoryObj = { render: () => <RecipientStory /> };
export const RecipientWithKnownAmount: StoryObj = {
  render: () => <RecipientStory knownAmount={{ value: '50', unit: 'GNOT' }} fee='0.001' />,
};
export const RecipientWithKnownAmountNoFee: StoryObj = {
  render: () => <RecipientStory knownAmount={{ value: '50', unit: 'GNOT' }} />,
};

export const PriceWithHolding: StoryObj = {
  render: () => (
    <WalletTurn
      title='GNOT price'
      messages={[
        { kind: 'user', id: '1', text: 'GNOT price' },
        { kind: 'assistant', id: '2', text: 'GNOT is **$0.1409**, up 0.72% over 24 hours.' },
        { kind: 'card', id: '3', card: { kind: 'exchanges', sourceChain: 'onyx-1', items: [] } },
      ]}
      renderCard={(): ReactElement => (
        <AiPriceCard
          price={0.1409}
          change24h={0.72}
          balance='412.52334'
          worth={58.12}
          history={{
            days: 7,
            source: 'GnoSwap',
            points: [0.131, 0.133, 0.129, 0.135, 0.138, 0.137, 0.1409]
              .map((price, day) => ({ at: Date.UTC(2026, 11, 17 + day), price: String(price) })),
          }}
          onClickSwap={noop}
          onClickBuy={noop}
          onClickSend={noop}
          onClickScan={noop}
        />
      )}
    />
  ),
};

export const ExchangesWithDeposit: StoryObj = {
  render: () => (
    <CardStory
      text='Where can I buy GNOT?'
      chainId='onyx-1'
      card={{
        kind: 'exchanges',
        sourceChain: 'onyx-1',
        items: [
          { name: 'KuCoin', url: 'https://www.kucoin.com/trade/GNOT-USDT' },
          { name: 'GnoSwap', url: 'https://gnoswap.io/' },
        ],
      }}
    />
  ),
};

export const StreamingNumbers: StoryObj = {
  render: () => (
    <AiThread
      networkName='Mainnet'
      header={chatHeader('GNOT price')}
      footer={<AiComposer compact value='' placeholder='Adena is working...' answering canStop onChange={noop} onSend={noop} onOpenPage={noop} />}
      turns={[
        <AiTurn
          key='1'
          unfinished={['2']}
          renderProposal={noProposal}
          renderCard={noCard}
          messages={[question, { kind: 'assistant', id: '2', text: answer }]}
        />,
      ]}
    />
  ),
};

export const HistoryResults: StoryObj = {
  render: () => (
    <AiLayout networkName='Mainnet' header={<AiPageHeader title='History' onBack={noop} />}>
      <div style={column(6)}>
        <AiRow icon='chat' title='Send 50 GNOT to Jin' description='Sent · confirmed 2:14 PM' success onClick={noop} />
        <AiRow icon='chat' title='Swap 50 GNOT for GNS' description='Swapped on GnoSwap · confirmed' success onClick={noop} />
        <AiRow icon='chat' title='GNOT price' onClick={noop} />
      </div>
    </AiLayout>
  ),
};

const WUGNOT = 'gno.land/r/gnoland/wugnot';
const callOf = (pkg_path: string, func: string, args: string[] | null, send = ''): TransactionRequest['messages'][number] =>
  ({ type: '/vm.m_call', value: { caller: OWNER, pkg_path, func, args, send, max_deposit: '' } });
const named = (...names: string[]): { name: string; role: null; token: null }[] =>
  names.map(name => ({ name, role: null, token: null }));
const WrappedSwapStory = ({ approved = '100000000' }: { approved?: string }): ReactElement => (
  <ProposalStory
    title='Swap on GnoSwap'
    text='Swap 100 GNOT for GNS on GnoSwap'
    placeholder='Change the amount or token'
    recipients={[]}
    tokens={(path): { symbol: string; decimals: number } | null =>
      (path === GNS ? { symbol: 'GNS', decimals: 6 } : path === 'ugnot' ? { symbol: 'GNOT', decimals: 6 } : null)}
    realmUses={(): { count: number; complete: boolean } => ({ count: 14, complete: true })}
    display={{
      verification: { ...verification, blockHeight: 4_182_352 },
      estimatedOutput: { token: GNS, amount: '48250000', decimals: 6 },
      calls: [
        { app: null, args: [] },
        {
          app: null,
          args: [...named('spender'), { name: 'amount', role: null, token: swapToken(`${WUGNOT}.wugnot`, 'wugnot') }],
        },
        {
          app: 'GnoSwap',
          args: [
            ...named('inputToken', 'outputToken'),
            { name: 'amountIn', role: 'pay', token: swapToken('ugnot', 'GNOT') },
            ...named('routeArr', 'quoteArr'),
            { name: 'amountOutMin', role: 'receive_min', token: swapToken(GNS, 'GNS') },
            ...named('deadline', 'referrer'),
          ],
        },
      ],
    }}
    request={proposal([
      callOf(WUGNOT, 'Deposit', null, '100000000ugnot'),
      callOf(WUGNOT, 'Approve', [ROUTER_ADDRESS, approved]),
      callOf('gno.land/r/gnoswap/router', 'ExactInSwapRoute', [
        `${WUGNOT}.wugnot`, GNS, '100000000', `${WUGNOT}.wugnot:${GNS}:3000`, '100', '47760000', '1799999999', '',
      ]),
    ])}
  />
);
export const ProposalSwapWrapped: StoryObj = { render: () => <WrappedSwapStory /> };
export const ProposalSwapLargeApproval: StoryObj = { render: () => <WrappedSwapStory approved='9223372036854775807' /> };

const StoppedStory = (props: Partial<React.ComponentProps<typeof AiStoppedPanel>>): ReactElement => (
  <WalletTurn
    title='Send GNOT'
    placeholder='Ask something else'
    messages={[
      { kind: 'user', id: '1', text: PAYEE_TEXT },
      { kind: 'card', id: '2', card: { kind: 'verification_stopped', reason: 'timeout', transfer: true } },
    ]}
    renderCard={(): ReactElement => (
      <AiStoppedPanel reason='timeout' transfer onTryAgain={noop} onSendInWallet={noop} {...props} />
    )}
  />
);
export const VerificationStopped: StoryObj = { render: () => <StoppedStory /> };
export const VerificationStoppedCall: StoryObj = { render: () => <StoppedStory reason='stale' transfer={false} /> };
export const VerificationStoppedRenewal: StoryObj = { render: () => <StoppedStory reason={null} maybeSent /> };

export const ProposalFailedNext: StoryObj = {
  render: () => (
    <ProposalStory
      text={PAYEE_TEXT}
      placeholder='Ask a follow-up'
      activity={activityOf('1', 'failed')}
      renderResult={({ hash = '' }): ReactElement => (
        <AiResultPanel
          hash={hash}
          {...transactionResult}
          result={{ ...transactionResult.result, success: false, failure: 'It ran out of gas.', changes: [] }}
        />
      )}
      renderFailedNext={(): ReactElement => (
        <AiNextList
          items={[
            { key: 'explain', icon: 'chart', title: 'Why did it run out of gas?', description: 'Explain this failure', onClick: noop },
            { key: 'wallet', icon: 'send', title: 'Send in Wallet instead', description: 'Open the manual send screen', onClick: noop },
          ]}
        />
      )}
    />
  ),
};

export const ProposalExpiredVerified: StoryObj = {
  render: () => (
    <ProposalStory
      request={{ ...sendRequest, expiresAt: 1 }}
      display={{ verification: { ...verification, checkedAt: Date.now() - 6 * 60_000 } }}
    />
  ),
};

export const CardShortfallWithFee: StoryObj = {
  render: () => (
    <WalletTurn
      title='Send GNOT'
      placeholder='Change the amount'
      messages={[
        { kind: 'user', id: '1', text: 'Send 500 GNOT to g153...1231' },
        {
          kind: 'card', id: '2', card: {
            kind: 'balance_shortfall', recipient: PAYEE, asset: swapToken('ugnot', 'GNOT'),
            required: '500000000', available: '412523340', shortfall: '87476660', reason: 'amount',
          },
        },
      ]}
      renderCard={(card): ReactElement | null => (card.kind === 'balance_shortfall'
        ? (
            <AiShortfallCard
              {...cardContext}
              card={card}
              fee='1000'
              recipientOf={(): RecipientCheck => ({ ...known, address: PAYEE })}
              renderSendMax={(): ReactElement => <AiSendMaxButton onClick={noop} />}
            />
          )
        : null)}
    />
  ),
};
