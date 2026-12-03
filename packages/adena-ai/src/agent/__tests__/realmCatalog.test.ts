import { createRealmCatalog, MAX_CATALOG_CANDIDATES, type RealmAction } from '../realmCatalog';
import { RECIPIENT } from '../testing/fakeWallet';

const action = (id: string, extra: Partial<RealmAction> = {}): RealmAction => ({
  id, title: `Title ${id}`, description: `Does ${id}.`, path: `gno.land/r/demo/${id}`, func: 'Run', ...extra,
});

describe('createRealmCatalog', () => {
  it.each([
    ['an id with capitals', action('Vote')],
    ['a path that is not a realm', action('a', { path: 'gno.land/p/demo/a' })],
    ['a path with a function suffix', action('a', { path: 'gno.land/r/demo/a.Run' })],
    ['an unexported function', action('a', { func: 'run' })],
    ['a multi-line title', action('a', { title: 'one\ntwo' })],
    ['an unsupported parameter type', action('a', { params: [{ name: 'xs', type: '[]string' }] })],
    ['a repeated parameter name', action('a', { params: [{ name: 'x', type: 'int' }, { name: 'x', type: 'int' }] })],
    ['a hint on two lines', action('a', { params: [{ name: 'x', type: 'int', hint: 'a\nb' }] })],
    ['no choices', action('a', { params: [{ name: 'x', type: 'string', choices: [] }] })],
    ['a choice that does not fit the type', action('a', { params: [{ name: 'x', type: 'int64', choices: [{ value: 'yes' }] }] })],
    ['a word shared by two choices', action('a', { params: [{ name: 'x', type: 'string', choices: [{ value: 'YES', aliases: ['ok'] }, { value: 'NO', aliases: ['OK'] }] }] })],
    ['a preset that does not fit the type', action('a', { params: [{ name: 'to', type: 'address', preset: 'carol' }] })],
    ['a preset outside the choices', action('a', { params: [{ name: 'x', type: 'string', preset: 'MAYBE', choices: [{ value: 'YES' }] }] })],
    ['a first step that is missing', action('a', { needs: 'nowhere' })],
    ['an alias that repeats a value in another case', action('a', { params: [{ name: 'x', type: 'string', choices: [{ value: 'YES', aliases: ['yes'] }] }] })],
  ])('rejects %s', (_case, bad) => {
    expect(() => createRealmCatalog([bad])).toThrow('Invalid realm action');
  });

  it('accepts a preset that fits and a chain of two, and resolves a step by id', async () => {
    const catalog = createRealmCatalog([
      action('first', { params: [{ name: 'to', type: 'address', preset: RECIPIENT }] }), action('second', { needs: 'first' }),
    ]);
    expect((await catalog.resolve('second'))?.id).toBe('second');
    expect(await catalog.resolve('missing')).toBeUndefined();
  });

  it.each([
    ['a chain of three', [action('a'), action('b', { needs: 'a' }), action('c', { needs: 'b' })]],
    ['a loop', [action('a', { needs: 'b' }), action('b', { needs: 'a' })]],
    ['an action that needs itself', [action('a', { needs: 'a' })]],
  ])('rejects %s', (_case, list) => {
    expect(() => createRealmCatalog(list)).toThrow('at most 2 steps');
  });

  it('rejects repeated ids', () => {
    expect(() => createRealmCatalog([action('a'), action('a')])).toThrow('distinct');
  });

  it('offers a small catalog whole', async () => {
    const catalog = createRealmCatalog([action('a'), action('b')]);
    expect((await catalog.find('anything')).map(({ id }) => id)).toEqual(['a', 'b']);
  });

  it('cuts a large catalog to the entries the request shares keywords or words with, best first', async () => {
    const many = Array.from({ length: MAX_CATALOG_CANDIDATES + 4 }, (_, index) => action(`x${index}`, { description: `Handles thing${index}.` }));
    many[3] = action('vote', { keywords: ['투표', 'vote'] });
    many[9] = action('reward', { title: 'Collect staking reward', description: 'Collects rewards.' });
    const catalog = createRealmCatalog(many);
    expect((await catalog.find('제안에 투표해줘')).map(({ id }) => id)).toEqual(['vote']);
    expect((await catalog.find('collect my reward and vote')).map(({ id }) => id)).toEqual(['vote', 'reward']);
    expect(await catalog.find('something unrelated')).toEqual([]);
  });
});
