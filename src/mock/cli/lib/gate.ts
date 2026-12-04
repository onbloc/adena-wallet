import { join } from 'node:path';

import { MOCK_CHAIN_CATALOG, MOCK_REALM_CATALOG } from '../../realm/catalog';
import type { RealmCatalog } from '../../../agent';
import { BENCH_SETS, type BenchSet } from './benchArgs';

/** The router set and the scenario sets `make gate` runs, in this order. */
export const GATE_TARGETS = ['router', 'route', 'args', 'follow', 'reads', 'realm', 'chain', 'para', 'held'] as const satisfies readonly ('router' | BenchSet)[];
export type GateTarget = (typeof GATE_TARGETS)[number];

/** The sample catalog a set needs, with the fake realm index; none for the others. */
export function catalogOf(target: GateTarget): RealmCatalog | undefined {
  return target === 'chain' ? MOCK_CHAIN_CATALOG : target === 'realm' || target === 'para' || target === 'held' ? MOCK_REALM_CATALOG : undefined;
}

export const scenariosOf = (target: Exclude<GateTarget, 'router'>) => BENCH_SETS[target];

/** `local-qwen`, `openai-gpt-6-luna`: the folder of one model's baselines, safe as a path part. */
export function modelKey(remote: boolean, model: string): string {
  return `${remote ? 'openai' : 'local'}-${model}`.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
}

export const baselinePath = (dir: string, key: string, target: GateTarget) => join(dir, key, `${target}.json`);

/** Which targets to run: all when no selector is given, else the comma-separated names, each of which must exist. */
export function chooseTargets(only: string | undefined): GateTarget[] {
  if (only === undefined) return [...GATE_TARGETS];
  const names = only.split(',').map(name => name.trim()).filter(Boolean);
  if (names.length === 0) throw new Error(`No gate targets selected; use: ${GATE_TARGETS.join(', ')}`);
  const unknown = names.filter(name => !(GATE_TARGETS as readonly string[]).includes(name));
  if (unknown.length > 0) throw new Error(`Unknown gate target ${unknown.join(', ')}; use: ${GATE_TARGETS.join(', ')}`);
  return GATE_TARGETS.filter(target => names.includes(target));
}
