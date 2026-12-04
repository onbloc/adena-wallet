import { BENCH_SETS, DEFAULT_REPEAT_RUNS, parseBenchArgs } from '../benchArgs';
import { EXTRA_SCENARIOS, SCENARIOS } from '../../../scenario/scenarios';

describe('parseBenchArgs', () => {
  it('runs every scenario once at temperature 0 by default', () => {
    const args = parseBenchArgs([]);

    expect(args.target).toEqual({ kind: 'scenarios', scenarios: BENCH_SETS.all });
    expect(args.runs).toBe(1);
    expect(args.settings).toEqual({ temperature: 0, maxOutputTokens: 512, reasoning: 'none' });
    expect(args.remote).toBe(false);
  });

  it('includes the base and extra safety scenarios exactly once in all', () => {
    const args = parseBenchArgs(['--set', 'all']);
    expect(args.target).toEqual({ kind: 'scenarios', scenarios: [...SCENARIOS, ...EXTRA_SCENARIOS] });
    expect(new Set(BENCH_SETS.all.map(({ name }) => name)).size).toBe(BENCH_SETS.all.length);
  });

  it.each(['o3', 'o3-2025-04-16'])('rejects remote models that would change the benchmark settings: %s', (model) => {
    expect(() => parseBenchArgs(['--remote', '--model', model, '--set', 'repeat'])).toThrow('must support reasoning none and temperature sampling');
  });

  it.each(['gpt-6-luna', 'gpt-4.1', 'gpt-5.4-mini-2026-03-17'])('keeps sampling settings on compatible remote models: %s', (model) => {
    expect(parseBenchArgs(['--remote', '--model', model, '--set', 'repeat'])).toMatchObject({
      remote: true, model, settings: { reasoning: 'none', temperature: 0.7, maxOutputTokens: 512 },
    });
  });

  it('does not apply the remote catalog to local model names', () => {
    expect(parseBenchArgs(['--model', 'my-local-model']).model).toBe('my-local-model');
  });

  it('samples the repeat set at temperature 0.7, many times, unless told otherwise', () => {
    expect(parseBenchArgs(['--set', 'repeat'])).toMatchObject({ runs: DEFAULT_REPEAT_RUNS, settings: { temperature: 0.7 } });
    expect(parseBenchArgs(['--set', 'repeat', '--runs', '3', '--temperature', '0'])).toMatchObject({ runs: 3, settings: { temperature: 0 } });
    expect(parseBenchArgs(['--set', 'follow', '--temperature', '0.7']).settings.temperature).toBe(0.7);
  });

  it('gives only the realm set the sample catalog', () => {
    expect(parseBenchArgs(['--set', 'realm']).realms).toBe('sample');
    expect(parseBenchArgs(['--set', 'chain']).realms).toBe('chain');
    expect(parseBenchArgs(['--set', 'all']).realms).toBeUndefined();
    expect(parseBenchArgs(['--prompt', 'vote on proposal 5']).realms).toBeUndefined();
    expect(parseBenchArgs(['--set', 'route', '--catalog']).realms).toBe('sample');
  });

  it('takes a file to keep the result in and one to compare with, with a bounded tolerance', () => {
    expect(parseBenchArgs(['--out', 'a.json', '--baseline', 'b.json', '--tolerance', '0.1'])).toMatchObject({ out: 'a.json', baseline: 'b.json', tolerance: 0.1 });
    expect(parseBenchArgs([]).tolerance).toBe(0);
    expect(() => parseBenchArgs(['--tolerance', '2'])).toThrow('--tolerance');
    expect(() => parseBenchArgs(['--prompt', 'hi', '--out', 'a.json'])).toThrow('scenario set');
  });

  it('runs one prompt many times at temperature 0', () => {
    expect(parseBenchArgs(['--prompt', 'Send half to carol'])).toMatchObject({
      target: { kind: 'prompt', prompt: 'Send half to carol' },
      runs: DEFAULT_REPEAT_RUNS,
      settings: { temperature: 0 },
    });
  });

  it('rejects what cannot run', () => {
    expect(() => parseBenchArgs(['--set', 'nope'])).toThrow('Unknown --set');
    expect(() => parseBenchArgs(['--set', 'ko', '--prompt', 'hi'])).toThrow('alternatives');
    expect(() => parseBenchArgs(['--prompt', '  '])).toThrow('empty');
    expect(() => parseBenchArgs(['--runs', '0'])).toThrow('--runs');
    expect(() => parseBenchArgs(['--runs', '1001'])).toThrow('--runs');
    expect(() => parseBenchArgs(['--temperature', '3'])).toThrow('--temperature');
    expect(() => parseBenchArgs(['--remote', '--url', 'http://x'])).toThrow('--url');
    expect(() => parseBenchArgs(['--bogus'])).toThrow('Unknown option');
  });

  it('does not treat inherited object keys as sets', () => {
    expect(() => parseBenchArgs(['--set', 'constructor'])).toThrow('Unknown --set');
  });
});
