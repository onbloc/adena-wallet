import theme from '@styles/theme';
import { act, render, screen } from '@testing-library/react';
import React from 'react';
import { ThemeProvider } from 'styled-components';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AiComposerNote, AiOutOfRunsCard, AiRunLimits } from './ai-run-limits';

// Local times, so that the texts are the same in every time zone.
const RESETS_AT = new Date(2027, 0, 4, 11, 0).getTime();
const limitsOf = (remaining: number, period: 'day' | 'week' = 'week') =>
  ({ unlimited: false, period, limit: 30, used: 30 - remaining, remaining, resetsAt: RESETS_AT }) as const;

describe('AI run limits', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['days before', new Date(2026, 11, 30, 23, 0), 'Resets in 5 days, on Mon, Jan 4 at 11:00 AM.'],
    ['the day before', new Date(2027, 0, 3, 9, 0), 'Resets in 1 day, on Mon, Jan 4 at 11:00 AM.'],
    ['on the day', new Date(2027, 0, 4, 0, 1), 'Resets today at 11:00 AM.'],
    ['just after it', new Date(2027, 0, 4, 11, 1), 'Resets today at 11:00 AM.'],
  ])('tells when the week starts over, %s', (_, now, text) => {
    vi.setSystemTime(now);
    render(
      <ThemeProvider theme={theme}><AiOutOfRunsCard limits={limitsOf(0)} onClickWallet={vi.fn()} /></ThemeProvider>,
    );
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByText(
      'This account has used all 30 free AI requests for this week. Your wallet works as usual.',
    )).toBeInTheDocument();
  });

  it('counts down on a card that stays open past midnight', () => {
    vi.setSystemTime(new Date(2026, 11, 30, 23, 0));
    render(
      <ThemeProvider theme={theme}><AiOutOfRunsCard limits={limitsOf(0)} onClickWallet={vi.fn()} /></ThemeProvider>,
    );
    expect(screen.getByText(/^Resets in 5 days/)).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(2 * 60 * 60_000);
    });
    expect(screen.getByText(/^Resets in 4 days/)).toBeInTheDocument();
  });

  it('says today for a service that still counts by the day', () => {
    render(
      <ThemeProvider theme={theme}>
        <AiRunLimits limits={limitsOf(18, 'day')} />
        <AiComposerNote limits={limitsOf(4, 'day')} />
        <AiOutOfRunsCard limits={limitsOf(0, 'day')} onClickWallet={vi.fn()} />
      </ThemeProvider>,
    );
    expect(screen.getByText('free requests left today')).toBeInTheDocument();
    expect(screen.getByText('free requests left today on this account')).toBeInTheDocument();
    expect(screen.getByText(/used all 30 free AI requests for today\./)).toBeInTheDocument();
    expect(screen.queryByText(/this week/)).toBeNull();
  });

  it('counts the requests left by the week', () => {
    render(
      <ThemeProvider theme={theme}>
        <AiRunLimits limits={limitsOf(18)} />
        <AiComposerNote limits={limitsOf(4)} />
        <AiComposerNote limits={limitsOf(18)} />
      </ThemeProvider>,
    );
    expect(screen.getByText('free requests left this week')).toBeInTheDocument();
    expect(screen.getByText('free requests left this week on this account')).toBeInTheDocument();
    expect(screen.getByText('AI can be wrong. Check before you approve.')).toBeInTheDocument();
  });
});
