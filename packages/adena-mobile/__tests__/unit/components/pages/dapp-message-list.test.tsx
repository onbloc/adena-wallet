import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import { DappMessageList, DappRequester } from '../../../../src/components/pages';

describe('DappMessageList', () => {
  const messages = [{
    title: 'Run',
    warning: 'This runs code with your account\'s permissions.',
    details: [{ label: 'Arguments', value: '1. "a"\n2. "b"' }],
    code: [{ name: 'main.gno', body: 'package main\nfunc main() {}' }],
  }];

  it('shows the warning, file and the full source once opened', async () => {
    const onToggleCode = jest.fn();
    const view = await render(<DappMessageList messages={messages} onToggleCode={onToggleCode} codeReviewPending />);

    expect(screen.getByText('This runs code with your account\'s permissions.')).toBeTruthy();
    expect(screen.getByText('Open the details and every code file to enable approval.')).toBeTruthy();
    expect(screen.getByText('View details')).toBeTruthy();
    expect(screen.queryByText('main.gno · 2 lines')).toBeNull();
    await fireEvent.press(screen.getByTestId('dapp-details-toggle-0'));
    expect(screen.getByText('Hide details')).toBeTruthy();
    expect(screen.getByText('main.gno · 2 lines')).toBeTruthy();
    expect(screen.queryByTestId('dapp-code-body-0:0')).toBeNull();
    await fireEvent.press(screen.getByTestId('dapp-code-toggle-0:0'));
    expect(onToggleCode).toHaveBeenCalledWith('0:0');

    await view.rerender(<DappMessageList messages={messages} expandedCode={['0:0']} onToggleCode={onToggleCode} />);
    expect(screen.getByTestId('dapp-code-body-0:0').props.children).toBe('package main\nfunc main() {}');
    expect(screen.getByRole('button', { name: 'Hide code' })).toBeTruthy();
  });
});

describe('DappMessageList calls', () => {
  const call = (send: string) => [{
    title: 'Call',
    details: [
      { label: 'Package', value: 'gno.land/r/demo/counter' },
      { label: 'Function', value: 'Increment' },
      { label: 'Arguments', value: '1. "a"' },
      { label: 'Send', value: send },
    ],
  }];

  it('keeps the target realm and attached funds visible while the other details are collapsed', async () => {
    await render(<DappMessageList messages={call('5 GNOT')} />);

    expect(screen.getByText('gno.land/r/demo/counter')).toBeTruthy();
    expect(screen.getByText('5 GNOT')).toBeTruthy();
    expect(screen.queryByText('1. "a"')).toBeNull();
    await fireEvent.press(screen.getByTestId('dapp-details-toggle-0'));
    expect(screen.getByText('1. "a"')).toBeTruthy();
    expect(screen.getAllByText('gno.land/r/demo/counter')).toHaveLength(1);
  });

  it('leaves a zero attachment in the collapsed details', async () => {
    await render(<DappMessageList messages={call('0 GNOT')} />);

    expect(screen.queryByText('0 GNOT')).toBeNull();
  });

  it('keeps a mixed coin list and a storage deposit cap visible', async () => {
    const [message] = call('0 GNOT, 5foo');

    await render(<DappMessageList messages={[{ ...message, details: [...message.details, { label: 'Max deposit', value: '2 GNOT' }] }]} />);

    expect(screen.getByText('0 GNOT, 5foo')).toBeTruthy();
    expect(screen.getByText('Max deposit')).toBeTruthy();
    expect(screen.getByText('2 GNOT')).toBeTruthy();
  });
});

describe('DappMessageList token functions', () => {
  const call = (name: string, args: string) => ({
    title: 'Call',
    functionName: name,
    details: [
      { label: 'Package', value: 'gno.land/r/demo/foo' },
      { label: 'Function', value: name },
      { label: 'Arguments', value: args },
      { label: 'Send', value: '0 GNOT' },
    ],
  });
  const ARGS = '1. "g1spender"\n2. "1000"';

  it.each(['Approve', 'TransferFrom', 'Transfer', 'SetApprovalForAll', 'SafeTransferFrom'])('shows the arguments of %s without opening the details', async (name) => {
    await render(<DappMessageList messages={[call(name, ARGS)]} />);

    expect(screen.getByText(ARGS)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('dapp-details-toggle-0'));
    expect(screen.getAllByText(ARGS)).toHaveLength(1);
  });

  it('keeps the arguments collapsed when the transfer is headlined', async () => {
    await render(<DappMessageList messages={[{ ...call('Transfer', ARGS), recipient: 'g1spender', sending: { amount: '1000', tokenPath: 'gno.land/r/demo/foo' } }]} />);

    expect(screen.queryByText(ARGS)).toBeNull();
  });
});

describe('DappMessageList sending', () => {
  const transfer = {
    title: 'Transfer',
    details: [{ label: 'To', value: 'g1recipient' }, { label: 'Amount', value: '2.182 GNOT' }],
    sending: { amount: '2.182 GNOT', usd: '$6,093.12', token: { symbol: 'GNOT' } },
  };

  it('headlines a value transfer as Sending with its USD value', async () => {
    await render(<DappMessageList messages={[transfer]} />);

    expect(screen.getByText('Sending')).toBeTruthy();
    expect(screen.queryByText('Transfer')).toBeNull();
    expect(screen.getByText('2.182 GNOT')).toBeTruthy();
    expect(screen.getByText('($6,093.12)')).toBeTruthy();
    expect(screen.getByText('G')).toBeTruthy();
  });

  it('shows the full recipient while details stay collapsed', async () => {
    const recipient = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

    await render(<DappMessageList messages={[{ ...transfer, recipient }, { title: 'Call', details: [{ label: 'Function', value: 'Transfer' }], recipient }]} />);

    expect(screen.getByTestId('dapp-recipient-0')).toHaveTextContent(`To ${recipient}`);
    // An unpriced token transfer keeps its recipient too.
    expect(screen.getByTestId('dapp-recipient-1')).toHaveTextContent(`To ${recipient}`);
  });

  it('headlines an unlisted token transfer with its raw amount and path, without a token image', async () => {
    await render(<DappMessageList messages={[{ title: 'Call', details: [], sending: { amount: '1500', tokenPath: 'gno.land/r/demo/bar20' } }]} />);

    expect(screen.getByText('Sending')).toBeTruthy();
    expect(screen.getByText('1500')).toBeTruthy();
    expect(screen.getByText('gno.land/r/demo/bar20 · raw amount')).toBeTruthy();
  });

  it('shows no recipient line for messages without one', async () => {
    await render(<DappMessageList messages={[{ title: 'Call', details: [{ label: 'Function', value: 'Swap' }] }]} />);

    expect(screen.queryByTestId('dapp-recipient-0')).toBeNull();
  });

  it('leaves the USD line out when the token has no price', async () => {
    await render(<DappMessageList messages={[{ ...transfer, sending: { ...transfer.sending, usd: undefined } }]} />);

    expect(screen.queryByText(/\(\$/)).toBeNull();
  });
});

describe('DappRequester', () => {
  it('shows the host of the self-declared origin and the Android caller', async () => {
    await render(<DappRequester origin='https://dapp.example.com:8443/path?q=1' callerPackage='com.android.chrome' />);

    expect(screen.getByTestId('dapp-origin').props.children).toBe('dapp.example.com:8443');
    expect(screen.getByText('Opened by com.android.chrome (reported by Android)')).toBeTruthy();
  });

  it('keeps a scheme-only origin and omits the caller line when Android did not report one', async () => {
    await render(<DappRequester origin='exampleapp:' />);

    expect(screen.getByTestId('dapp-origin').props.children).toBe('exampleapp:');
    expect(screen.queryByTestId('dapp-caller')).toBeNull();
  });

  it('truncates a long host at its start so the registrable domain stays visible', async () => {
    await render(<DappRequester origin='https://gnoswap.io.secure-login-verification-portal.attacker.com' />);

    expect(screen.getByTestId('dapp-origin').props).toMatchObject({ numberOfLines: 1, ellipsizeMode: 'head' });
  });

  it('notes that the app identity is unverified unless turned off', async () => {
    const view = await render(<DappRequester origin='https://gnoswap.io' />);

    expect(screen.getByTestId('dapp-identity-notice')).toHaveTextContent(/Unverified app\..*provided by the app/);
    await view.rerender(<DappRequester origin='https://gnoswap.io' identityNotice={false} />);
    expect(screen.queryByTestId('dapp-identity-notice')).toBeNull();
  });
});
