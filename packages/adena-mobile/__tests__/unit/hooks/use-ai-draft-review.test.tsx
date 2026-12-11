import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import React, { ReactElement } from 'react';
import { Button, Text } from 'react-native';

import { TransactionReviewSheet } from '../../../src/components/molecules';
import { AiDraft, AiTransferDraft } from '../../../src/domain/ai';
import { useAiDraftReview } from '../../../src/hooks/use-ai-draft-review';
import { useWalletSnapshot } from '../../../src/hooks/use-wallet-snapshot';
import { renderScreen, resetStores, setupWallet } from '../../helpers/render-screen';
import { networkById } from '../../helpers/service-fakes';
import { createTestContainer } from '../../helpers/test-container';

const RECIPIENT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

const setup = async (kind?: 'approval') => {
  const { env, account, network, address } = await setupWallet(createTestContainer());

  env.gno.state.balances[address] = '10000000ugnot';

  const token = { ...network.nativeToken, name: 'Gno.land', family: network.family, type: 'native' as const, isNative: true, networkId: network.id };
  const draft = await env.container.transactionService.createTransferDraft({ account, network, token, toAddress: RECIPIENT, amount: '1000000' });
  const transfer: AiTransferDraft = { kind: 'transfer', id: 'transfer', account, network, token, amount: '1000000', toAddress: RECIPIENT, draft, expiresAt: Date.now() + 300_000 };
  const perun = { ...token, id: 'gno.land/r/demo/foo.FOO', type: 'grc20' as const, name: 'Foo', symbol: 'FOO', denom: undefined, pkgPath: 'gno.land/r/demo/foo', isNative: false };
  const approval: AiDraft = {
    kind: 'approval',
    id: 'approval',
    account,
    network,
    token: perun,
    spenderAddress: RECIPIENT,
    amount: '2500000',
    expiresAt: Date.now() + 300_000,
    draft: await env.container.transactionService.createApproveDraft({ account, network, token: perun, spenderAddress: RECIPIENT, amount: '2500000' }),
  };
  const subject: AiDraft = kind === 'approval' ? approval : transfer;
  const settled = jest.fn();

  const Harness = (): ReactElement => {
    const wallet = useWalletSnapshot();
    const review = useAiDraftReview(wallet.account, wallet.network, settled);
    const [failure, setFailure] = React.useState('');

    return (
      <>
        <Button title='Review' onPress={(): void => { void review.open(subject).catch((error: Error) => setFailure(error.message)); }} />
        <Button title='Invalidate' onPress={(): void => { review.invalidate(); }} />
        <Text>{failure}</Text>
        {review.review && <TransactionReviewSheet {...review.review} />}
      </>
    );
  };

  return { env, transfer, settled, Harness };
};

describe('AI draft approval', () => {
  beforeEach(resetStores);

  it('never accesses signing keys until the reviewed transfer is explicitly confirmed', async () => {
    const { env, Harness, settled } = await setup();
    const accessKeys = jest.spyOn(env.container.keyringSession, 'withKeyPair');

    await renderScreen(Harness, { env });
    await fireEvent.press(screen.getByRole('button', { name: 'Review' }));
    const confirm = await screen.findByRole('button', { name: /^Send / });

    expect(env.gno.state.broadcasts).toEqual([]);
    expect(accessKeys).not.toHaveBeenCalled();

    await fireEvent.press(confirm);
    await waitFor(() => expect(env.gno.state.broadcasts).toHaveLength(1));
    expect(settled).toHaveBeenCalledWith('transfer', 'sent');
  });

  it('does not sign a reviewed draft after the wallet locks', async () => {
    const { env, Harness } = await setup();

    await renderScreen(Harness, { env });
    await fireEvent.press(screen.getByRole('button', { name: 'Review' }));
    await screen.findByRole('button', { name: /^Send / });
    env.container.keyringSession.close();
    await fireEvent.press(screen.getByRole('button', { name: /^Send / }));

    expect(await screen.findByText('Wallet context changed. Prepare the transaction again.')).toBeTruthy();
    expect(env.gno.state.broadcasts).toEqual([]);
  });

  it('does not sign a mainnet draft after switching to Onyx, even before the screen rerenders', async () => {
    const { env, Harness } = await setup();
    const accessKeys = jest.spyOn(env.container.keyringSession, 'withKeyPair');

    await renderScreen(Harness, { env });
    await fireEvent.press(screen.getByRole('button', { name: 'Review' }));
    await screen.findByRole('button', { name: /^Send / });
    env.container.networkService.selectNetwork(networkById('onyx-1').id);
    await fireEvent.press(screen.getByRole('button', { name: /^Send / }));

    expect(await screen.findByText('Wallet context changed. Prepare the transaction again.')).toBeTruthy();
    expect(accessKeys).not.toHaveBeenCalled();
    expect(env.gno.state.broadcasts).toEqual([]);
  });

  it('rechecks the selected network after asynchronous funds validation before signing', async () => {
    const { env, Harness } = await setup();
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const accessKeys = jest.spyOn(env.container.keyringSession, 'withKeyPair');
    const original = env.container.transactionService.assertSufficientFunds.bind(env.container.transactionService);

    jest.spyOn(env.container.transactionService, 'assertSufficientFunds').mockImplementation(async (...args) => {
      started.resolve();
      await release.promise;
      return original(...args);
    });
    await renderScreen(Harness, { env });
    await fireEvent.press(screen.getByRole('button', { name: 'Review' }));
    await screen.findByRole('button', { name: /^Send / });
    await fireEvent.press(screen.getByRole('button', { name: /^Send / }));

    await started.promise;
    env.container.networkService.selectNetwork(networkById('onyx-1').id);
    await act(async () => {
      release.resolve();
      await release.promise;
    });

    expect(await screen.findByText('Wallet context changed. Prepare the transaction again.')).toBeTruthy();
    expect(accessKeys).not.toHaveBeenCalled();
    expect(env.gno.state.broadcasts).toEqual([]);
  });

  it('ignores a late simulation after the review was invalidated', async () => {
    const { env, Harness } = await setup();
    let finish!: () => void;
    const original = env.container.transactionService.estimateFee.bind(env.container.transactionService);
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });

    jest.spyOn(env.container.transactionService, 'estimateFee').mockImplementation(async (...args) => {
      await gate;
      return original(...args);
    });
    await renderScreen(Harness, { env });
    await fireEvent.press(screen.getByRole('button', { name: 'Review' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Invalidate' }));
    await act(async () => {
      finish();
      await gate;
    });

    expect(screen.queryByRole('button', { name: /^Send / })).toBeNull();
    expect(env.gno.state.broadcasts).toEqual([]);
  });

  it('shows the same review as the Send flow: amount, recipient, network and total', async () => {
    const { env, Harness } = await setup();

    await renderScreen(Harness, { env });
    await fireEvent.press(screen.getByRole('button', { name: 'Review' }));
    await screen.findByRole('button', { name: /^Send / });

    expect(screen.getByText('Review send')).toBeTruthy();
    expect(screen.getByText('You send')).toBeTruthy();
    expect(screen.getByText('1')).toBeTruthy();
    expect(screen.getByText('GNOT')).toBeTruthy();
    expect(screen.getByText('From wallet')).toBeTruthy();
    expect(screen.getByText(RECIPIENT)).toBeTruthy();
    expect(screen.getByText('Total')).toBeTruthy();
  });

  it('reports a transfer that is only accepted into the mempool as submitted, not sent', async () => {
    const { env, Harness, settled } = await setup();

    jest.spyOn(env.container.transactionService, 'signAndBroadcast').mockResolvedValue({ hash: 'ABC', height: '0', committed: false });
    await renderScreen(Harness, { env });
    await fireEvent.press(screen.getByRole('button', { name: 'Review' }));
    await fireEvent.press(await screen.findByRole('button', { name: /^Send / }));

    await waitFor(() => expect(settled).toHaveBeenCalledWith('transfer', 'submitted', 'Submitted. Confirmation is pending.'));
  });

  it('reports a signed transfer with an unknown outcome as unconfirmed, never as dismissed', async () => {
    const { env, Harness, settled } = await setup();

    jest.spyOn(env.container.transactionService, 'signAndBroadcast').mockImplementation(async (_draft, _account, _network, options) => {
      options?.onSigned?.('HASH');
      throw new Error('socket closed');
    });
    await renderScreen(Harness, { env });
    await fireEvent.press(screen.getByRole('button', { name: 'Review' }));
    await fireEvent.press(await screen.findByRole('button', { name: /^Send / }));

    await waitFor(() => expect(settled).toHaveBeenCalledWith('transfer', 'unconfirmed', 'Outcome not confirmed. Check Activity before sending again.'));
    expect(settled).not.toHaveBeenCalledWith('transfer', 'dismissed', expect.anything());
  });

  it('refuses to open a proposal that expired while the chat waited, and says so', async () => {
    const { env, Harness } = await setup();
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 301_000);

    await renderScreen(Harness, { env });
    await fireEvent.press(screen.getByRole('button', { name: 'Review' }));

    expect(await screen.findByText('This transaction has expired. Ask the assistant again.')).toBeTruthy();
    expect(screen.queryByTestId('review-confirm')).toBeNull();
    now.mockRestore();
  });

  it('does not sign if the proposal expires after the review opens', async () => {
    const { env, Harness, transfer } = await setup();
    const accessKeys = jest.spyOn(env.container.keyringSession, 'withKeyPair');

    await renderScreen(Harness, { env });
    await fireEvent.press(screen.getByRole('button', { name: 'Review' }));
    const confirm = await screen.findByRole('button', { name: /^Send / });
    const now = jest.spyOn(Date, 'now').mockReturnValue(transfer.expiresAt);

    try {
      await fireEvent.press(confirm);

      expect(await screen.findByText('This transaction has expired. Ask the assistant again.')).toBeTruthy();
      expect(accessKeys).not.toHaveBeenCalled();
      expect(env.gno.state.broadcasts).toEqual([]);
    }
    finally {
      now.mockRestore();
    }
  });

  describe('an approval', () => {
    it('shows what the spender may use and who they are, and replaces the transfer wording', async () => {
      const { env, Harness } = await setup('approval');

      await renderScreen(Harness, { env });
      await fireEvent.press(screen.getByRole('button', { name: 'Review' }));
      await screen.findByRole('button', { name: /^Approve / });

      expect(screen.getByText('Review approval')).toBeTruthy();
      expect(screen.getByText('You approve')).toBeTruthy();
      expect(screen.getByText('2.5')).toBeTruthy();
      expect(screen.getByText('FOO')).toBeTruthy();
      expect(screen.getByText('Spender')).toBeTruthy();
      expect(screen.getByText(RECIPIENT)).toBeTruthy();
      expect(screen.getByText('gno.land/r/demo/foo')).toBeTruthy();
      expect(screen.getByText('Replaces an earlier approval for this spender and token')).toBeTruthy();
      expect(screen.queryByText('Total')).toBeNull();
      expect(screen.queryByText('To')).toBeNull();
    });

    it('signs it only after the user confirms, and reports it as sent', async () => {
      const { env, Harness, settled } = await setup('approval');
      const accessKeys = jest.spyOn(env.container.keyringSession, 'withKeyPair');

      await renderScreen(Harness, { env });
      await fireEvent.press(screen.getByRole('button', { name: 'Review' }));
      const confirm = await screen.findByRole('button', { name: /^Approve / });

      expect(accessKeys).not.toHaveBeenCalled();
      expect(env.gno.state.broadcasts).toEqual([]);

      await fireEvent.press(confirm);
      await waitFor(() => expect(env.gno.state.broadcasts).toHaveLength(1));
      expect(settled).toHaveBeenCalledWith('approval', 'sent');
    });
  });
});
