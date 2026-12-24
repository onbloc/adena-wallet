// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

const ai = vi.hoisted(() => ({ loaded: true, active: true, account: null as { key: string } | null }));
vi.mock('@hooks/ai/use-ai', () => ({ useAi: (): unknown => ai }));

import { AiAccountRoute } from './ai-account-route';

const tree = (): React.ReactElement => (
  <MemoryRouter initialEntries={['/ai/chat']}>
    <Routes>
      <Route path='/wallet' element={<p>Wallet home</p>} />
      <Route path='/ai/chat' element={<AiAccountRoute>{account => <p>{`Chat of ${account.key}`}</p>}</AiAccountRoute>} />
    </Routes>
  </MemoryRouter>
);

afterEach(cleanup);

describe('AiAccountRoute', () => {
  it('keeps to the first account it gets, also one that comes after the screen', () => {
    ai.loaded = false;
    ai.account = null;
    const { rerender } = render(tree());
    ai.loaded = true;
    ai.account = { key: 'first' };
    rerender(tree());
    expect(screen.getByText('Chat of first')).toBeInTheDocument();
    ai.account = { key: 'second' };
    rerender(tree());
    expect(screen.getByText('Wallet home')).toBeInTheDocument();
  });
});
