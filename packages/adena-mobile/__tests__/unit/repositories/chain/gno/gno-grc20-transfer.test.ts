import { buildGrc20ApproveMessage, buildGrc20TransferMessage, directCallArgs } from '../../../../../src/repositories/chain/gno/gno-grc20-transfer';
import { getGrc20CallLayout, getGrc20RegistryConfig } from '../../../../../src/resources';

const config = getGrc20RegistryConfig('gnoland-1');
const base = {
  caller: 'g1caller',
  registryKey: 'gno.land/r/demo/foo.FOO',
  toAddress: 'g1to',
  amount: '1500',
  config,
};

const runBody = (message: ReturnType<typeof buildGrc20TransferMessage>): string =>
  message.type === '/vm.m_run' ? message.value.package.files[0].body : '';

describe('directCallArgs', () => {
  const KEY = 'gno.land/r/demo/foo.FOO';
  const FACTORY_KEY = 'gno.land/r/demo/defi/grc20factory.PERUN';
  const transfer = (args: string[], layout?: 'token' | 'factory', key = KEY, name = 'Transfer') =>
    directCallArgs(layout, { name, args }, 'Transfer', key, 'g1to', '1500');

  it('builds the args from the trusted layout', () => {
    expect(transfer(['$to', '$amount'], 'token')).toEqual(['g1to', '1500']);
    expect(transfer(['PERUN', '$to', '$amount'], 'factory', FACTORY_KEY)).toEqual(['PERUN', 'g1to', '1500']);
    expect(directCallArgs('token', { name: 'Approve', args: ['$spender', '$amount'] }, 'Approve', KEY, 'g1router', '7')).toEqual(['g1router', '7']);
    expect(directCallArgs('factory', { name: 'Approve', args: ['PERUN', '$spender', '$amount'] }, 'Approve', FACTORY_KEY, 'g1router', '7'))
      .toEqual(['PERUN', 'g1router', '7']);
  });

  it('never calls directly without a trusted layout, whatever the route says', () => {
    expect(transfer(['$to', '$amount'])).toBeNull();
    expect(transfer(['FOO', '$to', '$amount'])).toBeNull();
    expect(directCallArgs('token', undefined, 'Transfer', KEY, 'g1to', '1500')).toBeNull();
  });

  it('rejects a route that disagrees with the layout, including a reordered one', () => {
    for (const args of [['$amount', '$to'], ['FOO', '$to', '$amount'], ['$to'], ['$to', '$amount', '$to'], ['g1attacker', '$amount'], ['$to', '1000000'], ['$to', '$$amount']]) {
      expect(transfer(args, 'token')).toBeNull();
    }

    for (const args of [['$to', '$amount'], ['$to', 'PERUN', '$amount'], ['BAR', '$to', '$amount'], ['0000001', '$to', '$amount'], ['perun', '$to', '$amount']]) {
      expect(transfer(args, 'factory', FACTORY_KEY)).toBeNull();
    }
  });

  it('rejects another function', () => {
    for (const name of ['Approve', 'TransferFrom', 'transfer', 'Burn']) {
      expect(transfer(['$to', '$amount'], 'token', KEY, name)).toBeNull();
    }

    expect(directCallArgs('token', { name: 'Transfer', args: ['$spender', '$amount'] }, 'Approve', KEY, 'g1router', '7')).toBeNull();
    expect(directCallArgs('token', { name: 'Approve', args: ['$to', '$amount'] }, 'Approve', KEY, 'g1router', '7')).toBeNull();
  });

  it('rejects empty values and keys without a symbol', () => {
    expect(directCallArgs('token', { name: 'Transfer', args: ['$to', '$amount'] }, 'Transfer', KEY, '', '1500')).toBeNull();
    expect(directCallArgs('token', { name: 'Transfer', args: ['$to', '$amount'] }, 'Transfer', KEY, 'g1to', '')).toBeNull();
    expect(directCallArgs('token', { name: 'Transfer', args: ['$to', '$amount'] }, 'Transfer', 'gno.land/r/demo/foo', 'g1to', '1500')).toBeNull();
  });
});

describe('getGrc20CallLayout', () => {
  it('knows only bundled tokens on their own chain', () => {
    expect(getGrc20CallLayout('gnoland-1', 'gno.land/r/gnoswap/gns.GNS')).toBe('token');
    expect(getGrc20CallLayout('gnoland-1', 'gno.land/r/demo/defi/grc20factory.PERUN')).toBe('factory');
    expect(getGrc20CallLayout('gnoland-1', 'gno.land/r/demo/defi/grc20factory.OTHER')).toBeUndefined();
    expect(getGrc20CallLayout('gnoland-1', 'gno.land/r/nym-thegnomic001/gnomic.GNOMIC')).toBeUndefined();
    expect(getGrc20CallLayout('custom-1', 'gno.land/r/gnoswap/gns.GNS')).toBeUndefined();
    expect(getGrc20CallLayout('gnoland-1', 'constructor')).toBeUndefined();
    expect(getGrc20CallLayout('__proto__', 'gno.land/r/gnoswap/gns.GNS')).toBeUndefined();
  });
});

describe('buildGrc20TransferMessage', () => {
  it('calls the token package directly with the trusted layout', () => {
    expect(buildGrc20TransferMessage({ ...base, route: { name: 'Transfer', args: ['$to', '$amount'] }, layout: 'token' })).toEqual({
      type: '/vm.m_call',
      value: { caller: 'g1caller', send: '', max_deposit: '', pkg_path: 'gno.land/r/demo/foo', func: 'Transfer', args: ['g1to', '1500'] },
    });
  });

  it('takes the registry path for a route that disagrees with the trusted layout or a token without one', () => {
    const cases: [string[], 'token' | undefined][] = [
      ...[['$to'], ['$amount'], ['g1attacker', '$amount'], ['$to', '1000000'], ['$amount', '$to'], ['$to', '$amount', '$owner'], ['0000001', '$to', '$amount']]
        .map((args): [string[], 'token'] => [args, 'token']),
      [['$to', '$amount'], undefined],
    ];

    for (const [args, layout] of cases) {
      const message = buildGrc20TransferMessage({ ...base, route: { name: 'Transfer', args }, layout });

      expect(message.type).toBe('/vm.m_run');
      expect(runBody(message)).toContain(`grc20reg0.Transfer(0, cur, "${base.registryKey}", address("g1to"), 1500); return`);
      expect(buildGrc20TransferMessage({ ...base, route: { name: 'Transfer', args }, layout, config: { ...config, helperPath: 'gno.land/r/helper' } }))
        .toMatchObject({ type: '/vm.m_call', value: { pkg_path: 'gno.land/r/helper', func: 'Transfer', args: [base.registryKey, 'g1to', '1500'] } });
    }
  });

  it('calls the realm of the registry key and rejects keys without one', () => {
    expect(buildGrc20TransferMessage({ ...base, registryKey: 'gno.land/r/demo/bar.BAR', route: { name: 'Transfer', args: ['$to', '$amount'] }, layout: 'token' }))
      .toMatchObject({ type: '/vm.m_call', value: { pkg_path: 'gno.land/r/demo/bar' } });
    expect(() => buildGrc20TransferMessage({ ...base, registryKey: 'weird', route: { name: 'Transfer', args: ['$to', '$amount'] } })).toThrow('invalid GRC20 token key');
    expect(() => buildGrc20TransferMessage({ ...base, registryKey: 'gno.land/r/demo/foo' })).toThrow('invalid GRC20 token key');
  });

  it('skips an unresolvable route', () => {
    expect(buildGrc20TransferMessage({ ...base, route: { name: 'Transfer', args: ['$owner'] } }).type).toBe('/vm.m_run');
    expect(buildGrc20TransferMessage({ ...base, route: { name: 'Transfer', args: ['$owner'] }, config: { ...config, helperPath: 'gno.land/r/helper' } }))
      .toMatchObject({ type: '/vm.m_call', value: { pkg_path: 'gno.land/r/helper', func: 'Transfer' } });
  });

  it('falls back to the helper realm', () => {
    expect(buildGrc20TransferMessage({ ...base, config: { ...config, helperPath: 'gno.land/r/helper' } })).toEqual({
      type: '/vm.m_call',
      value: { caller: 'g1caller', send: '', max_deposit: '', pkg_path: 'gno.land/r/helper', func: 'Transfer', args: [base.registryKey, 'g1to', '1500'] },
    });
  });

  it('builds a MsgRun that tries every registry in order', () => {
    const message = buildGrc20TransferMessage({ ...base, config: { ...config, registries: [{ path: 'gno.land/r/a/reg' }, { path: 'gno.land/r/b/reg' }] } });
    const body = runBody(message);

    expect(message).toMatchObject({ type: '/vm.m_run', value: { caller: 'g1caller', send: '', max_deposit: '', package: { name: 'main', path: '' } } });
    expect(message.type === '/vm.m_run' && message.value.package.files.map(file => file.name)).toEqual(['main.gno']);
    expect(body).toContain('\tgrc20reg0 "gno.land/r/a/reg"\n\tgrc20reg1 "gno.land/r/b/reg"');
    expect(body.indexOf('grc20reg0.Transfer(')).toBeLessThan(body.indexOf('grc20reg1.Transfer('));
    expect(body).toContain('panic("token is not registered: " + "gno.land/r/demo/foo.FOO")');
    expect(body.startsWith('package main\n')).toBe(true);
  });

  it('escapes user-controlled values in the MsgRun body', () => {
    const body = runBody(buildGrc20TransferMessage({ ...base, toAddress: 'g1"); panic("x', registryKey: 'gno.land/r/demo/foo.k"\n' }));

    expect(body).toContain('address("g1\\"); panic(\\"x")');
    expect(body).toContain('Get("gno.land/r/demo/foo.k\\"\\n")');
  });

  it('keeps huge amounts as integer literals', () => {
    expect(runBody(buildGrc20TransferMessage({ ...base, amount: '123456789012345678901234567890' }))).toContain(', 123456789012345678901234567890); return');
  });
});

describe('buildGrc20ApproveMessage', () => {
  const approve = { caller: 'g1caller', registryKey: base.registryKey, spender: 'g1spender', amount: '1500', config };

  it('calls the token package directly with the trusted layout', () => {
    expect(buildGrc20ApproveMessage({ ...approve, layout: 'token', route: { name: 'Approve', args: ['$spender', '$amount'] } })).toEqual({
      type: '/vm.m_call',
      value: { caller: 'g1caller', send: '', max_deposit: '', pkg_path: 'gno.land/r/demo/foo', func: 'Approve', args: ['g1spender', '1500'] },
    });
  });

  it('falls back to the registry when either the trusted layout or matching route is missing', () => {
    for (const input of [
      { ...approve, route: { name: 'Approve', args: ['$spender', '$amount'] } },
      { ...approve, layout: 'token' as const },
      { ...approve, layout: 'token' as const, route: { name: 'Approve', args: ['$owner'] } },
    ]) {
      const message = buildGrc20ApproveMessage(input);

      expect(message.type).toBe('/vm.m_run');
      expect(runBody(message)).toContain(`.Approve(0, cur, "${base.registryKey}", address("g1spender"), 1500)`);
    }
  });

  it.each(['', '-1', '1.5', '1; panic("x")', '0x10'])('never writes the non-digit amount %p into the MsgRun source', (amount) => {
    expect(() => buildGrc20ApproveMessage({ ...approve, amount })).toThrow('Enter an amount greater than zero');
  });
});
