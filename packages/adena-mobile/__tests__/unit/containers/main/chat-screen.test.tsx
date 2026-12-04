import Clipboard from '@react-native-clipboard/clipboard';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { AppState, AppStateStatus, Linking } from 'react-native';

import { ChatScreen } from '../../../../src/containers/main/chat-screen';
import { Activity } from '../../../../src/domain/activity';
import { AiApprovalDraft, AiRealmCallDraft, AiRunEvent, AiTransferDraft } from '../../../../src/domain/ai';
import { NftCollection } from '../../../../src/domain/nft';
import { useToastStore } from '../../../../src/stores/toast.store';
import { renderScreen, resetStores, setupWallet } from '../../../helpers/render-screen';
import { createTestContainer } from '../../../helpers/test-container';

const RECIPIENT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

const setup = async () => {
  const { env, account, network, address } = await setupWallet(createTestContainer());

  env.gno.state.balances[address] = '10000000ugnot';

  const service = env.container.aiAssistantService;
  const token = { ...network.nativeToken, name: 'Gno.land', family: network.family, type: 'native' as const, isNative: true, networkId: network.id };
  const draftFor = async (id: string): Promise<AiTransferDraft> => ({
    kind: 'transfer',
    id,
    account,
    network,
    token,
    amount: '1000000',
    toAddress: RECIPIENT,
    draft: await env.container.transactionService.createTransferDraft({ account, network, token, toAddress: RECIPIENT, amount: '1000000' }),
  });
  const callFor = (id: string): AiRealmCallDraft => ({
    kind: 'realm-call',
    id,
    account,
    network,
    pkgPath: 'gno.land/r/demo/poll',
    func: 'Vote',
    args: [{ name: 'id', type: 'int', value: '3' }, { name: 'voter', type: 'bool', value: 'true' }],
    send: '',
    draft: env.container.transactionService.createDraft(account, network, [{
      type: '/vm.m_call',
      value: { caller: address, send: '', max_deposit: '', pkg_path: 'gno.land/r/demo/poll', func: 'Vote', args: ['3', 'true'] },
    }], ''),
  });
  const approvalFor = async (id: string): Promise<AiApprovalDraft> => {
    const foo = { ...token, id: 'gno.land/r/demo/foo.FOO', type: 'grc20' as const, name: 'Foo', symbol: 'FOO', denom: undefined, pkgPath: 'gno.land/r/demo/foo', isNative: false };

    return {
      kind: 'approval',
      id,
      account,
      network,
      token: foo,
      spenderAddress: RECIPIENT,
      spenderName: 'Carol',
      amount: '10000000',
      draft: await env.container.transactionService.createApproveDraft({ account, network, token: foo, spenderAddress: RECIPIENT, amount: '10000000' }),
    };
  };
  const done: AiRunEvent = { type: 'done', aborted: false, warnings: [] };

  jest.spyOn(service, 'getConfig').mockResolvedValue({ provider: 'openai', model: 'm', hasApiKey: true, models: [] });
  const record = jest.spyOn(service, 'recordDraftOutcome').mockImplementation(() => undefined);
  const run = jest.spyOn(service, 'run');
  const ask = async (text: string): Promise<void> => {
    await fireEvent.changeText(screen.getByTestId('chat-input'), text);
    await fireEvent.press(screen.getByTestId('chat-send'));
  };

  return { env, account, network, draftFor, callFor, approvalFor, done, record, run, ask, address };
};

describe('ChatScreen transfer drafts', () => {
  beforeEach(resetStores);
  afterEach(() => jest.restoreAllMocks());

  it('stops only the running reply: drafts from earlier replies stay reviewable', async () => {
    const { env, draftFor, done, run, ask } = await setup();
    const first = await draftFor('first');
    const second = await draftFor('second');

    run.mockImplementationOnce(async function* () {
      yield { type: 'draft', draft: first };
      yield done;
    });
    run.mockImplementationOnce(async function* ({ signal }) {
      yield { type: 'draft', draft: second };
      const aborted = Promise.withResolvers<void>();

      signal?.addEventListener('abort', () => aborted.resolve());
      await aborted.promise;
      yield { ...done, aborted: true };
    });
    await renderScreen(ChatScreen, { env });
    await ask('send 1 GNOT');
    await screen.findByTestId('chat-draft-review-first');
    await ask('send 1 GNOT again');
    await screen.findByTestId('chat-draft-review-second');
    await fireEvent.press(screen.getByTestId('chat-stop'));

    await waitFor(() => expect(within(screen.getByTestId('chat-draft-second')).getByText('Dismissed')).toBeTruthy());
    expect(screen.getByTestId('chat-draft-review-first')).toBeTruthy();
  });

  it('keeps a prepared transfer reviewable through a transient inactive state, and dismisses it once the app is backgrounded', async () => {
    const { env, draftFor, done, run, ask } = await setup();
    const draft = await draftFor('transfer');
    let notify: (state: AppStateStatus) => void = () => undefined;

    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      notify = listener as (state: AppStateStatus) => void;
      return { remove: jest.fn() };
    });
    run.mockImplementationOnce(async function* () {
      yield { type: 'draft', draft };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('send 1 GNOT');
    await screen.findByTestId('chat-draft-review-transfer');

    await act(async () => notify('inactive'));
    expect(screen.getByTestId('chat-draft-review-transfer')).toBeTruthy();

    await act(async () => notify('background'));
    await waitFor(() => expect(within(screen.getByTestId('chat-draft-transfer')).getByText('Dismissed')).toBeTruthy());
  });

  it('marks a confirmed transfer Sent once, tells the assistant, and shows no warning for it', async () => {
    const { env, draftFor, done, run, record, ask } = await setup();
    const draft = await draftFor('transfer');

    run.mockImplementationOnce(async function* () {
      yield { type: 'draft', draft };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('send 1 GNOT');
    await fireEvent.press(await screen.findByTestId('chat-draft-review-transfer'));
    await fireEvent.press(await screen.findByRole('button', { name: /^Send / }));

    await waitFor(() => expect(within(screen.getByTestId('chat-draft-transfer')).getByText('Sent')).toBeTruthy());
    expect(record).toHaveBeenCalledWith({ networkId: draft.network.id, accountId: draft.account.id }, draft, 'sent');
    expect(screen.queryByText('Transaction confirmed.')).toBeNull();
    expect(screen.queryByTestId('chat-draft-activity-transfer')).toBeNull();
  });

  it('shows a prepared realm call as a card of its function and values, signs it from the shared review, and tells the assistant', async () => {
    const { env, callFor, done, run, record, ask } = await setup();
    const draft = callFor('call');

    run.mockImplementationOnce(async function* () {
      yield { type: 'draft', draft };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('call Vote on gno.land/r/demo/poll with id 3, voter true');

    const card = await screen.findByTestId('chat-draft-call');

    expect(within(card).getByText('Call Vote')).toBeTruthy();
    expect(within(card).getByText('gno.land/r/demo/poll')).toBeTruthy();
    expect(within(card).getByText('3')).toBeTruthy();
    expect(within(card).getByText('true')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('chat-draft-review-call'));
    await fireEvent.press(await screen.findByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(within(screen.getByTestId('chat-draft-call')).getByText('Sent')).toBeTruthy());
    expect(env.gno.state.broadcasts).toHaveLength(1);
    expect(record).toHaveBeenCalledWith({ networkId: draft.network.id, accountId: draft.account.id }, draft, 'sent');
  });

  it('shows a prepared approval as a card of the token, amount and spender, signs it from the shared review, and tells the assistant', async () => {
    const { env, approvalFor, done, run, record, ask } = await setup();
    const draft = await approvalFor('approval');

    run.mockImplementationOnce(async function* () {
      yield { type: 'draft', draft };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('approve carol to spend 10 FOO');

    const card = await screen.findByTestId('chat-draft-approval');

    expect(within(card).getByText('Approve 10 FOO')).toBeTruthy();
    expect(within(card).getByText(RECIPIENT)).toBeTruthy();
    expect(within(card).getByText('Carol')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('chat-draft-review-approval'));
    await fireEvent.press(await screen.findByRole('button', { name: /^Approve / }));

    await waitFor(() => expect(within(screen.getByTestId('chat-draft-approval')).getByText('Sent')).toBeTruthy());
    expect(env.gno.state.broadcasts).toHaveLength(1);
    expect(record).toHaveBeenCalledWith({ networkId: draft.network.id, accountId: draft.account.id }, draft, 'sent');
  });

  it('points an unconfirmed transfer to Activity instead of calling it dismissed', async () => {
    const { env, draftFor, done, run, record, ask } = await setup();
    const draft = await draftFor('transfer');

    jest.spyOn(env.container.transactionService, 'signAndBroadcast').mockImplementation(async (_draft, _account, _network, options) => {
      options?.onSigned?.('HASH');
      throw new Error('socket closed');
    });
    run.mockImplementationOnce(async function* () {
      yield { type: 'draft', draft };
      yield done;
    });
    const { navigation } = await renderScreen(ChatScreen, { env });

    await ask('send 1 GNOT');
    await fireEvent.press(await screen.findByTestId('chat-draft-review-transfer'));
    await fireEvent.press(await screen.findByRole('button', { name: /^Send / }));

    const card = await screen.findByTestId('chat-draft-transfer');

    await waitFor(() => expect(within(card).getByText('Check Activity')).toBeTruthy());
    expect(within(card).queryByText('Dismissed')).toBeNull();
    expect(record).toHaveBeenCalledWith(expect.anything(), draft, 'unconfirmed');
    await fireEvent.press(screen.getByTestId('chat-draft-activity-transfer'));

    expect(navigation.navigate).toHaveBeenCalledWith('Main', { screen: 'Activity' });
  });
});

describe('ChatScreen NFT lookups', () => {
  beforeEach(resetStores);
  afterEach(() => jest.restoreAllMocks());

  const collection: NftCollection = {
    id: 'gno.land/r/gnoswap/gnft.GNFT.0000000',
    packagePath: 'gno.land/r/gnoswap/gnft',
    name: 'Gnoswap NFT',
    symbol: 'GNFT',
    ownedCount: 1,
    supportsTokenUri: true,
    supportsMetadata: true,
  };
  const ref = { collectionId: collection.id, packagePath: collection.packagePath, nftId: '4' };
  const FOREIGN = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

  const lookup = async (owner: 'own' | 'foreign') => {
    const { env, done, run, ask, address } = await setup();

    jest.spyOn(env.container.nftService, 'getCollectionsOf').mockResolvedValue([collection]);
    jest.spyOn(env.container.nftService, 'getTokenUri').mockResolvedValue('https://example.test/4.png');
    run.mockImplementationOnce(async function* () {
      yield { type: 'nfts', address: owner === 'own' ? address : FOREIGN, items: [ref] };
      yield done;
    });
    const { navigation } = await renderScreen(ChatScreen, { env });

    await ask('show my NFTs');
    await screen.findByTestId('chat-nfts');

    return { navigation, env };
  };

  it('draws the NFTs a lookup returned like the NFT tab, with the collection name from the app data', async () => {
    const { env } = await lookup('own');

    expect(await screen.findByText('Gnoswap NFT')).toBeTruthy();
    expect(screen.getByText('#4')).toBeTruthy();
    expect(env.container.nftService.getCollectionsOf).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ id: 'gnoland-1' }));
  });

  it('opens the NFT detail for the account’s own NFT', async () => {
    const { navigation } = await lookup('own');

    await fireEvent.press(await screen.findByRole('button', { name: 'Gnoswap NFT #4' }));

    expect(navigation.navigate).toHaveBeenCalledWith('NftDetail', {
      collection,
      item: { collectionId: collection.id, packagePath: collection.packagePath, nftId: '4', name: 'Gnoswap NFT', symbol: 'GNFT' },
    });
  });

  it('shows an NFT of another address without opening a detail screen that could send it', async () => {
    const { navigation } = await lookup('foreign');

    await fireEvent.press(await screen.findByRole('button', { name: 'Gnoswap NFT #4' }));

    expect(navigation.navigate).not.toHaveBeenCalledWith('NftDetail', expect.anything());
  });
});

describe('ChatScreen transaction lookups', () => {
  beforeEach(resetStores);
  afterEach(() => jest.restoreAllMocks());

  const received: Activity = {
    hash: 'd70d3d608e8b481259a5baa77df5f16e7aca1c5025a81b59ac8b9c089e0d0a29',
    type: 'TRANSFER',
    typeName: 'Receive',
    title: 'Receive',
    status: 'SUCCESS',
    direction: 'in',
    amount: { value: '399000000', denom: 'ugnot' },
    from: 'g16tfjyefrgekf0l8zzccjy2c72nh2mscj3h893q',
    to: 'g12dz0vh9gk50wsjc7jvefs7l8fafraalcrvtypr',
    timestamp: '2025-01-02T10:00:00Z',
  };
  const approved: Activity = {
    hash: 'a'.repeat(64),
    type: 'CONTRACT_CALL',
    typeName: 'Contract Interaction',
    title: 'Approve',
    status: 'SUCCESS',
    direction: 'none',
    timestamp: '2025-01-01T10:00:00Z',
  };

  const lookup = async () => {
    const { env, done, run, ask } = await setup();

    run.mockImplementationOnce(async function* () {
      yield { type: 'activities', address: received.to as string, activities: [received, approved] };
      yield done;
    });
    const { navigation } = await renderScreen(ChatScreen, { env });

    await ask('show my recent transactions');

    return { navigation };
  };

  it('lists the transactions like the Activity tab: transfers and approvals under their day', async () => {
    await lookup();

    expect(await screen.findByText('Receive')).toBeTruthy();
    expect(screen.getByText('Approve')).toBeTruthy();
    expect(screen.getByText('January 2025')).toBeTruthy();
  });

  it('opens the transaction detail of a tapped row', async () => {
    const { navigation } = await lookup();

    await fireEvent.press(await screen.findByText('Approve'));

    expect(navigation.navigate).toHaveBeenCalledWith('ActivityDetail', { activity: approved });
  });
});

describe('ChatScreen conversations', () => {
  beforeEach(resetStores);
  afterEach(() => jest.restoreAllMocks());

  it('opens empty each time, forgetting the last conversation, which stays in the history', async () => {
    const { env, account, network, done, run, ask } = await setup();
    const reset = jest.spyOn(env.container.aiAssistantService, 'reset');

    run.mockImplementationOnce(async function* () {
      yield { type: 'text', delta: 'You hold 11 GNOT.' };
      yield done;
    });
    const first = await renderScreen(ChatScreen, { env });

    await ask('what do I hold?');
    expect(await screen.findByText('You hold 11 GNOT.')).toBeTruthy();
    await act(async () => first.unmount());

    await renderScreen(ChatScreen, { env });
    expect(await screen.findByTestId('chat-empty')).toBeTruthy();
    expect(screen.queryByText('You hold 11 GNOT.')).toBeNull();
    expect(reset).toHaveBeenCalledTimes(2);
    expect(env.container.aiHistoryService.list({ networkId: network.id, accountId: account.id })).toMatchObject([{ title: 'what do I hold?', turnCount: 1 }]);
  });

  it('saves each reply with what its lookups returned, so it can be drawn again', async () => {
    const { env, account, network, run, ask } = await setup();
    const activity: Activity = { hash: 'a'.repeat(64), type: 'TRANSFER', title: 'Receive', status: 'SUCCESS', direction: 'in', timestamp: '2025-01-02T10:00:00Z' };

    run.mockImplementationOnce(async function* () {
      yield { type: 'tool', id: 't', name: 'list_account_transactions', status: 'done' };
      yield { type: 'activities', address: RECIPIENT, activities: [activity] };
      yield { type: 'text', delta: 'Here are your transactions.' };
      yield { type: 'done', aborted: false, warnings: ['careful'] };
    });
    await renderScreen(ChatScreen, { env });
    await ask('show my transactions');
    await screen.findByText('Here are your transactions.');

    const [summary] = env.container.aiHistoryService.list({ networkId: network.id, accountId: account.id });
    const turns = env.container.aiHistoryService.get({ networkId: network.id, accountId: account.id }, summary.id)!.turns;

    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({
      prompt: 'show my transactions',
      text: 'Here are your transactions.',
      tools: [{ label: 'Transactions', status: 'done' }],
      warnings: ['careful'],
      activities: { address: RECIPIENT, activities: [activity] },
    });
  });

  it('starts a new conversation with New chat, leaving the one before in the history', async () => {
    const { env, account, network, done, run, ask } = await setup();

    run.mockImplementation(async function* () {
      yield { type: 'text', delta: 'ok' };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('first question');
    await screen.findAllByText('ok');
    await fireEvent.press(screen.getByTestId('chat-new'));
    await ask('second question');
    await waitFor(() => expect(env.container.aiHistoryService.list({ networkId: network.id, accountId: account.id })).toHaveLength(2));

    expect(env.container.aiHistoryService.list({ networkId: network.id, accountId: account.id }).map(item => [item.title, item.turnCount])).toEqual([['second question', 1], ['first question', 1]]);
  });

  it('records what became of a transfer the user confirmed after its reply was saved', async () => {
    const { env, account, network, draftFor, done, run, ask } = await setup();
    const draft = await draftFor('transfer');

    run.mockImplementationOnce(async function* () {
      yield { type: 'draft', draft };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('send 1 GNOT');
    await fireEvent.press(await screen.findByTestId('chat-draft-review-transfer'));
    await fireEvent.press(await screen.findByRole('button', { name: /^Send / }));
    await waitFor(() => expect(within(screen.getByTestId('chat-draft-transfer')).getByText('Sent')).toBeTruthy());

    const scope = { networkId: network.id, accountId: account.id };
    const [summary] = env.container.aiHistoryService.list(scope);

    expect(env.container.aiHistoryService.get(scope, summary.id)!.turns[0].drafts).toMatchObject([{ id: 'transfer', state: 'sent' }]);
  });

  it('opens the history from the top bar', async () => {
    const { env } = await setup();
    const { navigation } = await renderScreen(ChatScreen, { env });

    await fireEvent.press(await screen.findByRole('button', { name: 'Chat history' }));

    expect(navigation.navigate).toHaveBeenCalledWith('ChatHistory');
  });
});

describe('ChatScreen transaction detail lookups', () => {
  beforeEach(resetStores);
  afterEach(() => jest.restoreAllMocks());

  const HASH = 'a'.repeat(64);
  const sent: Activity = {
    hash: HASH,
    type: 'TRANSFER',
    typeName: 'Sent',
    title: 'Sent',
    status: 'SUCCESS',
    direction: 'out',
    amount: { value: '15000000', denom: 'ugnot' },
    from: 'g16tfjyefrgekf0l8zzccjy2c72nh2mscj3h893q',
    to: 'g1nf5f04rk9t56pzdwve6rhe5gvneq6gvk2vc2pz',
    networkFee: { value: '1030', denom: 'ugnot' },
    height: 1840188,
    timestamp: '2026-11-26T15:27:41Z',
  };

  const lookup = async (activity: Activity = sent) => {
    jest.spyOn(Clipboard, 'setString').mockImplementation(() => undefined);
    const { env, done, run, ask } = await setup();

    run.mockImplementationOnce(async function* () {
      yield { type: 'transaction', activity };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask(`${HASH} 트랜잭션 정보 알려줘`);
  };

  it('shows the transaction in the chat as the Activity detail does, without a tap', async () => {
    await lookup();

    expect(await screen.findByText('15 GNOT')).toBeTruthy();
    expect(screen.getByText('Sent')).toBeTruthy();
    expect(screen.getByText(/November 2[67], 2026/)).toBeTruthy();
    // The main rows lead with the counterparty; the sender waits behind "Show more".
    expect(screen.getByText('To')).toBeTruthy();
    expect(screen.getByText('g1nf5f...2vc2pz')).toBeTruthy();
    expect(screen.getByText('Network cost')).toBeTruthy();
    expect(screen.queryByText('Block')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getByText('Block')).toBeTruthy();
    expect(screen.getByText('1840188')).toBeTruthy();
    expect(screen.getByText('From')).toBeTruthy();
  });

  it('marks a failed transaction', async () => {
    await lookup({ ...sent, status: 'FAIL' });

    expect(await screen.findByText('Failed')).toBeTruthy();
  });

  it('shows no title for a call, since the indexer does not say which function it called', async () => {
    const call: Activity = { hash: HASH, type: 'CONTRACT_CALL', typeName: 'Contract Interaction', title: 'Contract Interaction', status: 'SUCCESS', direction: 'none', height: 1616018, timestamp: '2026-12-04T09:06:00Z' };

    await lookup(call);

    expect(await screen.findByText('Transaction details')).toBeTruthy();
    expect(screen.queryByText('Contract Interaction')).toBeNull();

    // Only the Type row, behind "Show more", names it.
    await fireEvent.press(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getAllByText('Contract Interaction')).toHaveLength(1);
    expect(screen.getByText('1616018')).toBeTruthy();
  });

  it('copies a full address from its shortened row', async () => {
    await lookup();

    await fireEvent.press(await screen.findByRole('button', { name: 'Copy to address' }));

    expect(Clipboard.setString).toHaveBeenCalledWith(sent.to);
  });

  it('opens the transaction on its explorer, and says so when it cannot', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockRejectedValueOnce(new Error('no handler'));

    await lookup();
    await fireEvent.press(await screen.findByRole('button', { name: 'View on Gnoscan' }));

    expect(open).toHaveBeenCalledWith(expect.stringContaining(`txhash=${HASH}`));
    await waitFor(() => expect(useToastStore.getState().toast).toMatchObject({ tone: 'error', message: 'Couldn’t open Gnoscan' }));
  });
});

describe('ChatScreen balance lookups', () => {
  beforeEach(resetStores);
  afterEach(() => jest.restoreAllMocks());

  const FOREIGN = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
  const assets = [
    { kind: 'native', assetId: 'ugnot', symbol: 'GNOT', amount: '11000000', decimals: 6 },
    // Not in the wallet's token list: drawn from the lookup's own symbol and decimals.
    { kind: 'token', assetId: 'gno.land/r/gnoswap/gns', symbol: 'GNS', amount: '2500000', decimals: 6 },
  ] as const;

  const lookup = async (owner: 'own' | 'foreign') => {
    const { env, done, run, ask, address } = await setup();

    run.mockImplementationOnce(async function* () {
      yield { type: 'balances', account: owner === 'own' ? address : FOREIGN, assets: [...assets] };
      yield done;
    });
    const { navigation } = await renderScreen(ChatScreen, { env });

    await ask('show all my balances');
    await screen.findByTestId('chat-assets');

    return { navigation };
  };

  it('draws the balances like the home token list, from the wallet’s token data where it has it', async () => {
    await lookup('own');

    expect(await screen.findByText('11 GNOT')).toBeTruthy();
    expect(screen.getByText('2.5 GNS')).toBeTruthy();
  });

  it('opens the token page of one of the wallet’s own tokens', async () => {
    const { navigation } = await lookup('own');

    await fireEvent.press(await screen.findByText('11 GNOT'));

    expect(navigation.navigate).toHaveBeenCalledWith('TokenDetails', { tokenId: 'ugnot' });
  });

  it('shows a looked-up address’s balances without a token page of its own to open', async () => {
    const { navigation } = await lookup('foreign');

    await fireEvent.press(await screen.findByText('11 GNOT'));

    expect(navigation.navigate).not.toHaveBeenCalledWith('TokenDetails', expect.anything());
  });
});
