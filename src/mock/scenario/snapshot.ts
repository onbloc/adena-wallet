// A bench result kept as a file, and the comparison of a new result with a kept one: what got
// worse, what got better, what is new. The point of a number is to be compared with the last one.
import type { BenchmarkReport } from './benchmark';

export type BenchSnapshot = {
  version: 1;
  /** `local:<url> (<model>)` or `openai:<model>`. */
  model: string;
  /** The `--set` name. */
  set: string;
  settings: { temperature: number; maxOutputTokens: number };
  runsPerItem: number;
  startedAt: string;
  items: { name: string; passed: number; runs: number; reasons: { text: string; count: number }[] }[];
};

export function snapshotOf(report: BenchmarkReport, meta: Pick<BenchSnapshot, 'model' | 'set' | 'settings' | 'startedAt'>): BenchSnapshot {
  return {
    version: 1,
    ...meta,
    runsPerItem: report.runsPerItem,
    items: report.items.map(({ name, passed, runs, reasons }) => ({ name, passed, runs, reasons })),
  };
}

/** Parses a kept snapshot; throws when the file is not one, so a wrong file is never compared. */
export function parseSnapshot(text: string): BenchSnapshot {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error('The baseline is not valid JSON.'); }
  const snapshot = value as Partial<BenchSnapshot> | null;
  const valid = snapshot !== null && typeof snapshot === 'object' && snapshot.version === 1 && Array.isArray(snapshot.items)
    && snapshot.items.every(item => typeof item?.name === 'string' && Number.isSafeInteger(item.passed) && Number.isSafeInteger(item.runs) && item.runs > 0);
  if (!valid) throw new Error('The baseline is not a bench snapshot (version 1).');
  return snapshot as BenchSnapshot;
}

export type Change = { name: string; before: number; after: number };

export type Comparison = {
  /** The pass rate fell by more than the tolerance. */
  regressions: Change[];
  improvements: Change[];
  /** In the new result only, and not passing every run. */
  added: { name: string; rate: number }[];
  /** In the baseline only: the scenario was removed, renamed or not run. */
  missing: string[];
  /** Different model or settings, which makes the numbers a different measurement. */
  warnings: string[];
};

const rate = ({ passed, runs }: { passed: number; runs: number }) => passed / runs;

/** `tolerance` is the pass-rate drop (0 to 1) still counted as noise; 0 for a deterministic run. */
export function compareSnapshots(baseline: BenchSnapshot, current: BenchSnapshot, tolerance = 0): Comparison {
  const before = new Map(baseline.items.map(item => [item.name, item]));
  const result: Comparison = { regressions: [], improvements: [], added: [], missing: [], warnings: [] };
  if (baseline.model !== current.model) result.warnings.push(`model differs: ${baseline.model} -> ${current.model}`);
  if (baseline.settings.temperature !== current.settings.temperature || baseline.settings.maxOutputTokens !== current.settings.maxOutputTokens) {
    result.warnings.push('generation settings differ');
  }
  for (const item of current.items) {
    const old = before.get(item.name);
    before.delete(item.name);
    if (!old) {
      if (item.passed < item.runs) result.added.push({ name: item.name, rate: rate(item) });
      continue;
    }
    const change = { name: item.name, before: rate(old), after: rate(item) };
    if (change.after < change.before - tolerance) result.regressions.push(change);
    else if (change.after > change.before) result.improvements.push(change);
  }
  result.missing = [...before.keys()];
  return result;
}

const pct = (value: number) => `${(value * 100).toFixed(0)}%`;

/** The comparison as lines: regressions first, since they decide the exit code. */
export function formatComparison(comparison: Comparison, tolerance = 0): string[] {
  const lines = ['', `=== Compared with the baseline${tolerance > 0 ? ` (tolerance ${pct(tolerance)})` : ''} ===`];
  for (const warning of comparison.warnings) lines.push(`warning: ${warning}`);
  for (const { name, before, after } of comparison.regressions) lines.push(`REGRESSION ${name}: ${pct(before)} -> ${pct(after)}`);
  for (const { name, before, after } of comparison.improvements) lines.push(`improved   ${name}: ${pct(before)} -> ${pct(after)}`);
  for (const { name, rate: value } of comparison.added) lines.push(`new, failing ${name}: ${pct(value)}`);
  for (const name of comparison.missing) lines.push(`missing    ${name}`);
  lines.push(`${comparison.regressions.length} regression(s), ${comparison.improvements.length} improvement(s), ${comparison.added.length} new failing, ${comparison.missing.length} missing`);
  return lines;
}
