import type { RealmAction } from '../realmCatalog';
import { checkRealmAction, keywordEvidence, readRealmReply, renderRealmProposal, trimRealmIndex, type PendingRealm, type RealmTarget } from '../realmDiscovery';

const target = (id: string): RealmTarget => ({
  id, title: `Title ${id}`, description: `Does ${id}.`, path: `gno.land/r/demo/${id}`, func: 'Run',
  signature: 'func Run(cur realm, n int64)', params: [{ name: 'n', type: 'int64' }], hints: { n: 'the number' }, choices: {}, presets: {},
});
const pending = (targets: RealmTarget[], confirmed = false): PendingRealm => ({ request: 'do it', targets, confirmed, account: 'a', chainId: 'c' });

describe('readRealmReply', () => {
  it.each(['yes', 'Yes.', '네', 'ok', '1', '1번', '첫 번째', 'first'])('confirms the only target with %s', reply => {
    expect(readRealmReply(reply, pending([target('a')]))).toEqual({ kind: 'confirm', target: target('a') });
  });

  it.each([['2', 'b'], ['2번', 'b'], ['second one', 'b'], ['두 번째', 'b'], ['#1', 'a'], ['3rd', 'c']])('picks the numbered target with %s', (reply, id) => {
    expect(readRealmReply(reply, pending([target('a'), target('b'), target('c')]))).toEqual({ kind: 'confirm', target: target(id) });
  });

  it('asks which one when several are offered and the reply is a bare yes', () => {
    expect(readRealmReply('yes', pending([target('a'), target('b')]))).toEqual({ kind: 'which' });
  });

  it.each(['no', 'No!', '아니요', '취소', 'cancel'])('declines with %s, even once confirmed', reply => {
    expect(readRealmReply(reply, pending([target('a')]))).toEqual({ kind: 'decline' });
    expect(readRealmReply(reply, pending([target('a')], true))).toEqual({ kind: 'decline' });
  });

  it.each(['3', '0', 'yes please send it', 'send 5 GNOT to carol', ''])('treats %j as something else', reply => {
    expect(readRealmReply(reply, pending([target('a'), target('b')]))).toBeUndefined();
  });

  it('never re-confirms a target that was already confirmed', () => {
    expect(readRealmReply('yes', pending([target('a')], true))).toBeUndefined();
    expect(readRealmReply('1', pending([target('a')], true))).toBeUndefined();
  });
});

describe('renderRealmProposal', () => {
  it('names the verified function, what is needed and that nothing was prepared, in English', () => {
    const text = renderRealmProposal('vote', [target('a')]);
    expect(text).toContain('Title a: Does a.');
    expect(text).toContain('gno.land/r/demo/a.Run(n int64)');
    expect(text).toContain('n (int64: the number)');
    expect(text).toContain('Nothing has been prepared yet');
  });

  it('answers in Korean when the request is Korean, and numbers several targets', () => {
    const text = renderRealmProposal('투표해줘', [target('a'), target('b')]);
    expect(text).toContain('1. Title a');
    expect(text).toContain('2. Title b');
    expect(text).toContain('아직 아무것도 준비되지 않았습니다');
  });
});

describe('checkRealmAction', () => {
  const action: RealmAction = { id: 'a', title: 'A', description: 'A.', path: 'gno.land/r/demo/a', func: 'Run', params: [{ name: 'n', type: 'int64' }] };
  const index = (functions: { name: string; signature: string }[], path = action.path) => ({ kind: 'result', value: { untrustedData: { path, functions } } });
  const run = { name: 'Run', signature: 'func Run(cur realm, n int64) bool' };

  it('accepts exactly the declared function and returns what the index shows', () => {
    expect(checkRealmAction(action, index([run]))).toEqual({ ok: true, signature: run.signature, params: [{ name: 'n', type: 'int64' }] });
  });

  it('accepts the indexed parameters when the entry declares none', () => {
    expect(checkRealmAction({ ...action, params: undefined }, index([run]))).toMatchObject({ ok: true, params: [{ name: 'n', type: 'int64' }] });
  });

  it.each([
    ['a denied read, naming the code and why', { kind: 'denied', code: 'MCP_RESULT_TOO_LARGE' }, 'harness read limit'],
    ['an answer that is not an index', { kind: 'result', value: {} }, 'no usable answer'],
    ['the index of another realm', index([run], 'gno.land/r/demo/b'), 'answered for gno.land/r/demo/b'],
    ['no such function', index([{ name: 'Other', signature: 'func Other(cur realm)' }]), 'no function Run'],
    ['several such functions', index([run, run]), '2 functions named Run'],
    ['a function that does not cross', index([{ name: 'Run', signature: 'func Run(n int64)' }]), 'cannot be called here'],
    ['other parameters', index([{ name: 'Run', signature: 'func Run(cur realm, n string)' }]), 'the index has (n string), the catalog declares (n int64)'],
  ])('says why it does not match: %s', (_case, output, reason) => {
    const checked = checkRealmAction(action, output);
    expect(checked.ok).toBe(false);
    expect(checked.ok ? '' : checked.reason).toContain(reason);
  });
});

describe('trimRealmIndex', () => {
  const functions = (count: number) => Array.from({ length: count }, (_, i) => ({ name: `Func${i}`, signature: `func Func${i}(cur realm, n int64)` }));
  const index = (count: number) => ({ kind: 'result', value: { untrustedData: { path: 'gno.land/r/demo/a', functions: functions(count) } } });

  it('keeps a large index to the functions asked for and counts the rest', () => {
    const trimmed = trimRealmIndex(index(370), name => name === 'Func7') as ReturnType<typeof index>;
    expect(trimmed.value.untrustedData).toEqual({ path: 'gno.land/r/demo/a', functions: [functions(8)[7]], omittedFunctions: 369 });
  });

  it('leaves a small index, and anything that is not an index, as it is', () => {
    const small = index(5);
    expect(trimRealmIndex(small, () => false)).toBe(small);
    const denied = { kind: 'denied', code: 'MCP_TOOL_ERROR' };
    expect(trimRealmIndex(denied, () => false)).toBe(denied);
    const notIndex = { kind: 'result', value: { untrustedData: { text: 'x'.repeat(13_000) } } };
    expect(trimRealmIndex(notIndex, () => false)).toBe(notIndex);
  });
});

describe('keywordEvidence', () => {
  const action: RealmAction = { id: 'a', title: 'A', description: 'A.', path: 'gno.land/r/demo/a', func: 'Run', keywords: ['unwrap', 'wgnot', '언랩'] };

  it.each([
    ['Unwrap 5 wGNOT', true],
    ['wGNOT를 풀어줘', true],
    ['wGNOT 5000000 언랩해줘', true],
    ['UNWRAP IT', true],
    ['swap 1 GNOT for GNS', false],
    ['GNOT를 GNS로 바꿔줘', false],
    ['', false],
  ])('%j: %s', (text, expected) => {
    expect(keywordEvidence(action, text)).toBe(expected);
  });

  it('has nothing to check for an entry without keywords', () => {
    expect(keywordEvidence({ ...action, keywords: undefined }, 'anything')).toBe(true);
    expect(keywordEvidence({ ...action, keywords: [] }, 'anything')).toBe(true);
  });
});
