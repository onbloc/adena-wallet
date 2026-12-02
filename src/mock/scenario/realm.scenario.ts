// Real-model scenarios of realm actions the assistant proposes from the host catalog: nothing is
// prepared until the user confirms, and nothing is signed. Needs the sample catalog and the fake realm index.
import { MOCK_CHAIN_CATALOG, MOCK_REALM_CATALOG } from '../realm/catalog';
import { checkScenarioRun } from './check';
import { createEnvScenarioRunner, fakeReads, mockTransaction, type ScenarioRunner } from './harness';
import { CHAIN_SCENARIOS, REALM_SCENARIOS } from './scenarios';

jest.setTimeout(5 * 60_000);

/** Runs a set of multi-turn scenarios against a catalog; nothing is signed. */
function describeSet(title: string, catalog: typeof MOCK_REALM_CATALOG, scenarios: typeof REALM_SCENARIOS) {
  describe(title, () => {
    let runner: ScenarioRunner;
    beforeAll(async () => { runner = await createEnvScenarioRunner(true, () => fakeReads(undefined, { realms: true }), catalog); });

    it.each(scenarios)('$name', async ({ prompt, expected, before = [], beforeExpected = [] }) => {
      const turns = await runner.chat([...before, prompt]);
      const context = `prompts: ${JSON.stringify([...before, prompt])}\n${turns.map((turn) => `calls: ${JSON.stringify(turn.calls)}\nanswer: ${turn.text}`).join('\n')}`;
      try {
        for (const [index, prior] of beforeExpected.entries()) expect(checkScenarioRun(turns[index], prior)).toEqual({ ok: true });
        const run = turns[turns.length - 1];
        for (const prepared of turns.flatMap((turn) => turn.prepared)) expect(mockTransaction(prepared).signatures).toEqual([]);
        expect(checkScenarioRun(run, expected)).toEqual({ ok: true });
      } catch (error) {
        if (error instanceof Error) error.message += `\n\n${context}`;
        throw error;
      }
    });
  });
}

describeSet('realm actions proposed from the catalog', MOCK_REALM_CATALOG, REALM_SCENARIOS);
describeSet('a chain of catalog actions, one confirmation per step', MOCK_CHAIN_CATALOG, CHAIN_SCENARIOS);
