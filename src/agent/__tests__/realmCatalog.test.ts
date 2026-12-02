import { createRealmCatalog, MAX_CATALOG_CANDIDATES, type RealmAction } from '../realmCatalog';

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
  ])('rejects %s', (_case, bad) => {
    expect(() => createRealmCatalog([bad])).toThrow('Invalid realm action');
  });

  it('rejects repeated ids', () => {
    expect(() => createRealmCatalog([action('a'), action('a')])).toThrow('distinct');
  });

  it('offers a small catalog whole and keeps its titles for the router', async () => {
    const catalog = createRealmCatalog([action('a'), action('b')]);
    expect((await catalog.find('anything')).map(({ id }) => id)).toEqual(['a', 'b']);
    expect(catalog.titles).toEqual(['Title a', 'Title b']);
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
