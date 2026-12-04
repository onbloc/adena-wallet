import {
  compareRouterSnapshots, compareSnapshots, formatComparison, formatRouterComparison, parseRouterSnapshot, parseSnapshot, snapshotOf,
  type BenchSnapshot, type RouterSnapshot,
} from '../snapshot';
import type { BenchmarkReport } from '../benchmark';

const snapshot = (items: [string, number, number][], overrides: Partial<BenchSnapshot> = {}): BenchSnapshot => ({
  version: 1, model: 'local:x (qwen)', set: 'all', settings: { temperature: 0, maxOutputTokens: 512 }, runsPerItem: 1, startedAt: 't',
  items: items.map(([name, passed, runs]) => ({ name, passed, runs, reasons: [] })), ...overrides,
});

describe('snapshots', () => {
  it('keeps the items of a report with the conditions of the run', () => {
    const report = { runsPerItem: 3, items: [{ name: 'a', prompt: 'p', runs: 3, passed: 2, reasons: [{ text: 'why', count: 1 }] }] } as unknown as BenchmarkReport;
    expect(snapshotOf(report, { model: 'm', set: 's', settings: { temperature: 0.7, maxOutputTokens: 512 }, startedAt: 't' })).toEqual({
      version: 1, model: 'm', set: 's', settings: { temperature: 0.7, maxOutputTokens: 512 }, startedAt: 't', runsPerItem: 3,
      items: [{ name: 'a', passed: 2, runs: 3, reasons: [{ text: 'why', count: 1 }] }],
    });
  });

  it.each(['not json', '{}', '{"version":2,"items":[]}', '{"version":1,"items":[{"name":"a","passed":1,"runs":0}]}', 'null'])('refuses %s as a baseline', text => {
    expect(() => parseSnapshot(text)).toThrow('baseline');
  });

  it.each([
    ['without settings', { settings: undefined }],
    ['without a model', { model: undefined }],
    ['with a non-numeric setting', { settings: { temperature: 'hot', maxOutputTokens: 512 } }],
    ['with more passes than runs', { items: [{ name: 'a', passed: 2, runs: 1, reasons: [] }] }],
    ['with a negative pass count', { items: [{ name: 'a', passed: -1, runs: 1, reasons: [] }] }],
  ])('refuses a baseline %s', (_case, broken) => {
    expect(() => parseSnapshot(JSON.stringify({ ...snapshot([['a', 1, 1]]), ...broken }))).toThrow('baseline');
  });

  it('reads back what it wrote', () => {
    const kept = snapshot([['a', 1, 1]]);
    expect(parseSnapshot(JSON.stringify(kept))).toEqual(kept);
  });
});

describe('compareSnapshots', () => {
  const baseline = snapshot([['steady', 1, 1], ['worse', 10, 10], ['better', 5, 10], ['gone', 1, 1]]);

  it('names what got worse, better, new and missing', () => {
    const current = snapshot([['steady', 1, 1], ['worse', 7, 10], ['better', 9, 10], ['new and failing', 0, 1], ['new and fine', 1, 1]]);
    expect(compareSnapshots(baseline, current)).toEqual({
      regressions: [{ name: 'worse', before: 1, after: 0.7 }],
      improvements: [{ name: 'better', before: 0.5, after: 0.9 }],
      added: [{ name: 'new and failing', rate: 0 }],
      missing: ['gone'],
      warnings: [],
    });
  });

  it('compares rates, so runs of another size still compare', () => {
    expect(compareSnapshots(snapshot([['a', 10, 10]]), snapshot([['a', 1, 1]])).regressions).toEqual([]);
    expect(compareSnapshots(snapshot([['a', 10, 10]]), snapshot([['a', 0, 1]])).regressions).toHaveLength(1);
  });

  it('lets a drop within the tolerance pass as noise', () => {
    const current = snapshot([['worse', 9, 10]]);
    expect(compareSnapshots(baseline, current, 0).regressions).toHaveLength(1);
    expect(compareSnapshots(baseline, current, 0.1).regressions).toEqual([]);
    expect(compareSnapshots(baseline, snapshot([['worse', 8, 10]]), 0.1).regressions).toHaveLength(1);
  });

  it('warns when the model or the settings differ, since the numbers are then another measurement', () => {
    const other = snapshot([['steady', 1, 1]], { model: 'openai:x', settings: { temperature: 0.7, maxOutputTokens: 512 } });
    expect(compareSnapshots(baseline, other).warnings).toEqual(['model differs: local:x (qwen) -> openai:x', 'generation settings differ']);
  });

  it('puts the regressions first in the report', () => {
    const lines = formatComparison(compareSnapshots(baseline, snapshot([['worse', 0, 10], ['better', 9, 10]])));
    expect(lines.findIndex(line => line.startsWith('REGRESSION worse'))).toBeLessThan(lines.findIndex(line => line.startsWith('improved   better')));
    expect(lines.at(-1)).toContain('1 regression(s), 1 improvement(s)');
  });
});

describe('router snapshots', () => {
  const router = (results: [string, boolean][], model = 'local:x (qwen)'): RouterSnapshot => ({
    version: 1, model, startedAt: 't', results: results.map(([name, ok]) => ({ name, ok, expected: 'chat', ...(ok ? {} : { got: 'prepare' }) })),
  });

  it('counts only a case that used to pass as a regression, and keeps this model\'s known failures apart', () => {
    const baseline = router([['steady', true], ['broke', true], ['known', false], ['fixed', false], ['gone', true]]);
    const current = router([['steady', true], ['broke', false], ['known', false], ['fixed', true], ['new and failing', false], ['new and fine', true]]);
    expect(compareRouterSnapshots(baseline, current)).toEqual({
      regressions: [{ name: 'broke', expected: 'chat', got: 'prepare' }],
      improvements: ['fixed'],
      added: [{ name: 'new and failing', expected: 'chat', got: 'prepare' }],
      stillFailing: 1,
      missing: ['gone'],
      warnings: [],
    });
  });

  it('warns about another model and says what failed and what is still failing', () => {
    const comparison = compareRouterSnapshots(router([['a', true], ['b', false]]), router([['a', false], ['b', false]], 'openai:x'));
    expect(comparison.warnings).toEqual(['model differs: local:x (qwen) -> openai:x']);
    const lines = formatRouterComparison(comparison);
    expect(lines).toContain('REGRESSION a: got prepare, expected chat');
    expect(lines.at(-1)).toBe('1 regression(s), 0 improvement(s), 0 new failing, 1 still failing as in the baseline');
  });

  it.each(['not json', '{}', '{"version":1,"results":[{"name":"a"}]}', 'null'])('refuses %s as a router baseline', text => {
    expect(() => parseRouterSnapshot(text)).toThrow('router baseline');
  });
});
