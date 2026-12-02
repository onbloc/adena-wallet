import { readRealmReply, renderRealmProposal, type PendingRealm, type RealmTarget } from '../realmDiscovery';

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
