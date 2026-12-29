const mocks = vi.hoisted(() => ({
  available: true,
  revoked: false,
  schedules: [] as unknown[],
  readSchedules: vi.fn(),
  stopSchedule: vi.fn(async (): Promise<void> => undefined),
}));

vi.mock('@hooks/ai/use-ai', () => ({
  useAi: (): unknown => ({
    loaded: true, active: false, consentRequired: false, account: null, available: mocks.available,
  }),
}));
vi.mock('@hooks/ai/use-ai-schedules', () => ({
  useAiSchedules: (): unknown => {
    mocks.readSchedules();
    return mocks.schedules;
  },
}));
vi.mock('@common/ai/start-ai-schedule', () => ({ stopSchedule: mocks.stopSchedule }));
vi.mock('@components/pages/ai/ai-consent', () => ({ AiConsent: (): null => null }));
vi.mock('@pages/popup/ai/home', () => ({ AiHome: (): null => null }));
vi.mock('@hooks/use-network', () => ({
  useNetwork: (): unknown => ({ currentNetwork: { networkName: 'Onyx' }, failedNetwork: false }),
}));
vi.mock('@hooks/use-app-navigate', () => ({ default: (): unknown => ({ navigate: vi.fn() }) }));
vi.mock('@hooks/use-current-account', () => ({
  useCurrentAccount: (): unknown => ({ currentAccount: { type: 'HD_WALLET' } }),
}));
vi.mock('@hooks/use-load-images', () => ({
  useLoadImages: (): unknown => ({ addLoadingImages: vi.fn(), completeImageLoading: vi.fn() }),
}));
vi.mock('@hooks/wallet/use-chain-block-time', () => ({ useChainBlockTime: (): null => null }));
vi.mock('@hooks/wallet/use-current-session-revoked', () => ({
  useIsCurrentSessionRevoked: (): boolean => mocks.revoked,
}));
vi.mock('@hooks/wallet/use-home-lifecycle', () => ({ useHomeLifecycle: vi.fn() }));
vi.mock('@hooks/wallet/use-vesting-info', () => ({ useVestingInfo: (): unknown => ({ vestingInfo: null }) }));
vi.mock('@hooks/wallet/use-main-portfolio', () => ({
  useMainPortfolio: (): unknown => ({
    balance: {
      mainTokenBalance: null,
      currentBalances: [],
      loadingTokenKeys: new Set(),
      errorNetworkIds: new Set(),
    },
    tokens: [],
    tokenPrices: {},
    portfolioValue: null,
    headline: { mode: 'native', loading: true },
    mainBalanceValue: '',
  }),
}));

import theme from '@styles/theme';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import { WalletHome } from '.';

const running = {
  id: '1',
  owner: `g1${'q'.repeat(38)}`,
  state: 'active',
  trigger: { kind: 'interval' },
  intervalSeconds: 3600,
  completed: 0,
  maxRuns: 5,
  nextSlot: 0,
  action: {
    kind: 'messages',
    messages: [{ type: '/bank.MsgSend', value: { to_address: `g1${'p'.repeat(38)}`, amount: '1000000ugnot' } }],
  },
};

const home = (): HTMLElement => render(
  <QueryClientProvider client={new QueryClient()}>
    <ThemeProvider theme={theme}>
      <WalletHome />
    </ThemeProvider>
  </QueryClientProvider>,
).container;

/** Swaps the styles for what Firefox before 121 makes of them: it drops every `:has` rule. */
const withoutHas = (run: () => void): void => {
  const originals = Array.from(document.querySelectorAll('style'));
  const read = (rule: CSSRule): string => {
    const { selectorText, conditionText, cssRules } = rule as CSSStyleRule & CSSSupportsRule;
    if (selectorText?.includes(':has(')) return '';
    if (conditionText === 'not selector(:has(*))') return Array.from(cssRules, read).join('');
    return rule.cssText;
  };
  const legacy = document.createElement('style');
  legacy.textContent = originals.flatMap(style => Array.from(style.sheet?.cssRules ?? [], read)).join('');
  originals.forEach(style => style.remove());
  document.head.append(legacy);
  try {
    run();
  }
  finally {
    legacy.remove();
    document.head.append(...originals);
  }
};

describe('wallet home with running schedules', () => {
  beforeEach(() => {
    mocks.available = true;
    mocks.revoked = false;
    mocks.schedules = [running];
    mocks.readSchedules.mockClear();
    mocks.stopSchedule.mockClear();
  });

  afterEach(cleanup);

  it('shows them inside the page, below the network label and above the balance', () => {
    const container = home();
    const main = container.querySelector('main') as HTMLElement;
    const card = screen.getByRole('region', { name: 'Running schedules' });

    expect(Array.from(container.children)).toEqual([main]);
    expect(Array.from(main.children).map(child => child.className).slice(0, 4))
      .toEqual(['offline-banner-slot', 'network-label-wrapper', 'notice-slot', 'token-balance-wrapper']);
    expect(main.querySelector('.notice-slot')).toContainElement(card);
  });

  it('takes no space without a running schedule', () => {
    mocks.schedules = [{ ...running, state: 'done' }];
    const slot = home().querySelector('.notice-slot') as HTMLElement;

    expect(slot).toBeEmptyDOMElement();
    expect(getComputedStyle(slot).display).toBe('none');
  });

  it('keeps Stop usable while the page is dimmed for a revoked session', () => {
    mocks.revoked = true;
    const container = home();
    const style = (selector: string): CSSStyleDeclaration =>
      getComputedStyle(container.querySelector(selector) as HTMLElement);

    expect(style('.token-balance-wrapper').pointerEvents).toBe('none');
    expect(style('.notice-slot').pointerEvents).toBe('auto');
    expect(style('.notice-slot').opacity).toBe('1');
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(mocks.stopSchedule).toHaveBeenCalledWith(running);
  });

  it('dims only the content of the bars above the cards, so they do not show through', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    mocks.revoked = true;
    const container = home();
    const opacity = (selector: string): string =>
      getComputedStyle(container.querySelector(selector) as HTMLElement).opacity;

    for (const bar of ['.offline-banner-slot', '.network-label-wrapper']) {
      expect(opacity(bar)).toBe('1');
      expect(opacity(`${bar} > *`)).toBe('0.5');
    }
  });

  it('keeps those bars opaque on a browser without :has', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    mocks.revoked = true;
    const container = home();
    const opacity = (selector: string): string =>
      getComputedStyle(container.querySelector(selector) as HTMLElement).opacity;

    withoutHas(() => {
      for (const bar of ['.offline-banner-slot', '.network-label-wrapper']) {
        expect(opacity(bar)).toBe('1');
        expect(opacity(`${bar} > *`)).toBe('0.5');
      }
      expect(opacity('.token-balance-wrapper')).toBe('0.5');
    });
  });

  it('takes clicks on the dimmed bars, so none reaches a Stop hidden under them', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    mocks.revoked = true;
    const container = home();
    const pointerEvents = (selector: string): string =>
      getComputedStyle(container.querySelector(selector) as HTMLElement).pointerEvents;

    for (const bar of ['.offline-banner-slot', '.network-label-wrapper']) {
      expect(pointerEvents(bar)).toBe('auto');
      expect(pointerEvents(`${bar} > *`)).toBe('none');
    }
  });

  it('dims those bars as a whole without a running schedule', () => {
    mocks.revoked = true;
    mocks.schedules = [];
    const label = home().querySelector('.network-label-wrapper') as HTMLElement;

    expect(getComputedStyle(label).opacity).toBe('0.5');
  });

  it('reads no schedule in a build without the AI', () => {
    mocks.available = false;
    home();

    expect(mocks.readSchedules).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: 'Running schedules' })).not.toBeInTheDocument();
  });
});
