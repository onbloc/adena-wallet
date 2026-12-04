import { baselinePath, catalogOf, chooseTargets, GATE_TARGETS, modelKey } from '../gate';

describe('gate', () => {
  it('names the folder of a model\'s baselines safely', () => {
    expect(modelKey(false, 'qwen')).toBe('local-qwen');
    expect(modelKey(true, 'gpt-6-luna')).toBe('openai-gpt-6-luna');
    // One path segment whatever the name: nothing here can leave the baselines folder.
    expect(modelKey(true, '../../etc/Passwd')).toBe('openai-..-..-etc-passwd');
    expect(modelKey(true, '../../etc/Passwd')).not.toContain('/');
    expect(modelKey(false, 'a b/c')).toBe('local-a-b-c');
    expect(baselinePath('benchmarks', 'local-qwen', 'router')).toBe('benchmarks/local-qwen/router.json');
  });

  it('runs every target by default, in order, or the named ones in that order', () => {
    expect(chooseTargets(undefined)).toEqual([...GATE_TARGETS]);
    expect(chooseTargets('realm, router')).toEqual(['router', 'realm']);
  });

  it.each(['', '  ', ',', ' , , '])('rejects an explicit selector with no targets: %j', only => {
    expect(() => chooseTargets(only)).toThrow('No gate targets selected');
  });

  it('refuses a target it does not know', () => {
    expect(() => chooseTargets('router,nope')).toThrow('Unknown gate target nope');
  });

  it('gives only the sets that need one a catalog', () => {
    expect(catalogOf('realm')).toBeDefined();
    expect(catalogOf('chain')).toBeDefined();
    expect(catalogOf('route')).toBeUndefined();
    expect(catalogOf('router')).toBeUndefined();
  });
});
