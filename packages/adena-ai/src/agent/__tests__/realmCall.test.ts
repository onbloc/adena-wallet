import { argumentMentioned, canonicalArgument, choiceMentioned, namedFunctions, parseCrossingFunction, realmPaths, resolveChoice, type RealmChoice } from '../realmCall';
import { RECIPIENT } from '../testing/fakeWallet';

describe('parseCrossingFunction', () => {
  it('keeps the parameters after cur realm, expanding grouped names', () => {
    expect(parseCrossingFunction('Move', 'func Move(cur realm, from, to address, amount int64) (int64, error)')).toEqual({
      name: 'Move',
      params: [{ name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'amount', type: 'int64' }],
    });
    expect(parseCrossingFunction('Ping', 'func Ping(cur realm)')).toEqual({ name: 'Ping', params: [] });
  });

  it.each([
    ['BalanceOf', 'func BalanceOf(owner address) int64'],
    ['Ping', 'func Ping()'],
    ['Set', 'func Set(cur realm, values []string)'],
    ['Set', 'func Set(cur realm, value *Config)'],
    ['Set', 'func Set(cur realm, values ...int)'],
    ['Set', 'func Set(cur realm, int64)'],
    ['Set', 'func Set(cur realm, _ int64)'],
    ['Set', 'func Set(cur realm, other realm)'],
    ['Set', 'func Get(cur realm, id int64)'],
    ['set', 'func set(cur realm, id int64)'],
    ['Set', `func Set(cur realm, ${Array.from({ length: 9 }, (_, i) => `a${i} int`).join(', ')})`],
  ])('rejects %s from %s', (name, signature) => {
    expect(parseCrossingFunction(name, signature)).toBeUndefined();
  });
});

describe('canonicalArgument', () => {
  it.each([
    ['int8', '-128', '-128'], ['int8', '127', '127'], ['int8', '-129', undefined], ['int8', '128', undefined],
    ['int64', '-9223372036854775808', '-9223372036854775808'], ['int64', '9223372036854775808', undefined],
    ['uint64', '18446744073709551615', '18446744073709551615'], ['uint64', '18446744073709551616', undefined],
    ['uint', '-1', undefined], ['int', '1.5', undefined], ['int', '1e3', undefined], ['int', '007', '7'],
    ['bool', 'true', 'true'], ['bool', 'yes', undefined],
    ['address', RECIPIENT.toUpperCase(), RECIPIENT], ['address', `${RECIPIENT.slice(0, -1)}x`, undefined],
    ['string', 'hello world', 'hello world'], ['string', 'line\nbreak', undefined], ['string', 'x'.repeat(257), undefined],
    ['float64', '1', undefined],
  ])('%s %s -> %s', (type, value, expected) => {
    expect(canonicalArgument(type, value)).toBe(expected);
  });
});

describe('argumentMentioned', () => {
  it.each([
    ['int64', '100', 'Vote 100을 넣어줘', true],
    ['int64', '1', 'amount 1.5', false],
    ['int64', '5', 'amount 1.5', false],
    ['int64', '1', 'amount 1,000', false],
    ['int64', '5', 'amount -5', false],
    ['int64', '-5', 'amount -5', true],
    ['int64', '3', 'id 3, please', true],
    ['address', RECIPIENT, `to ${RECIPIENT.toUpperCase()}에게`, true],
    ['address', RECIPIENT, `to ${RECIPIENT}x`, false],
    ['bool', 'true', 'set ok true.', true],
    ['bool', 'true', 'set ok untrue', false],
    ['string', 'alice', 'register alice', true],
    ['string', 'alice', 'register malice', false],
    ['string', '', 'register', false],
  ])('%s %s in %s: %s', (type, value, text, expected) => {
    expect(argumentMentioned(text, type, value)).toBe(expected);
  });
});

describe('realm references', () => {
  it('reads one realm path and keeps a function suffix separate', () => {
    expect(realmPaths('Call gno.land/r/demo/users.Register with alice.')).toEqual(['gno.land/r/demo/users']);
    expect(realmPaths('Call Register on gno.land/r/demo/users.')).toEqual(['gno.land/r/demo/users']);
    expect(realmPaths('Call gno.land/r/demo/Users Register')).toEqual([]);
    expect(realmPaths('gno.land/r/a/b or gno.land/r/a/c')).toEqual(['gno.land/r/a/b', 'gno.land/r/a/c']);
    expect(realmPaths('Call gno.land/p/demo/avl Set')).toEqual([]);
  });

  it('prefers exact-case function names over case-insensitive matches', () => {
    const functions = [{ name: 'Register' }, { name: 'Call' }, { name: 'Vote' }];
    expect(namedFunctions('call Register on gno.land/r/demo/users', functions)).toEqual([{ name: 'Register' }]);
    expect(namedFunctions('register on gno.land/r/demo/users', functions)).toEqual([{ name: 'Register' }]);
    expect(namedFunctions('Call Register', functions)).toEqual([{ name: 'Register' }, { name: 'Call' }]);
    expect(namedFunctions('gno.land/r/demo/vote 실행해줘', functions)).toEqual([]);
  });
});

describe('choices of a parameter', () => {
  const vote: RealmChoice[] = [{ value: 'YES', aliases: ['agree', '찬성'] }, { value: 'NO', aliases: ['against', '반대'] }];

  it.each([
    ['Vote YES on 5', 'YES', true],
    ['vote yes on 5', 'YES', true],
    ['I agree with it', 'YES', true],
    ['5번 제안에 찬성으로 투표해줘', 'YES', true],
    ['Vote against 5', 'NO', true],
    ['5번 제안에 반대 투표', 'NO', true],
    ['Vote against 5', 'YES', false],
    ['Vote on 5', 'YES', false],
    ['Vote yes or against 5', 'YES', false],
    ['Vote yes or against 5', 'NO', false],
    ['Vote yesterday', 'YES', false],
    ['Vote nope', 'NO', false],
  ])('%s: %s is written %s', (text, value, expected) => {
    expect(choiceMentioned(text, vote, value)).toBe(expected);
  });

  it('resolves a model-written value or alias to the value, in any case, and nothing else', () => {
    expect(resolveChoice('yes', vote)).toBe('YES');
    expect(resolveChoice(' 반대 ', vote)).toBe('NO');
    expect(resolveChoice('maybe', vote)).toBeUndefined();
  });
});
