/// <reference types="node" />
// Checks the sample realm catalog against the live index: each action's realm must still list the
// declared function with the declared parameters. A realm upgrade that changes one makes the agent
// silently stop proposing it, which the bench (a fake index) cannot show. Read-only; exits 1 on drift.
//
//   make catalog-check                          mainnet (ONBLOC_MCP_URL / ONBLOC_CHAIN_ID override)
import { checkRealmAction } from '../../agent';
import { DEFAULT_BUDGET, Harness } from '../../harness/core';
import { createOnblocToolSource } from '../../harness/mcp';
import { MOCK_REALM_ACTIONS } from '../realm/catalog';
import { resolveOnblocEnv } from './lib/cli';

async function main() {
  const { endpoint, account, chainId } = resolveOnblocEnv(process.env);
  console.log(`index: ${endpoint} (${chainId})`);
  const harness = new Harness({
    toolSources: [createOnblocToolSource({ endpoint, chainId })],
    budget: { ...DEFAULT_BUDGET, maxToolCalls: MOCK_REALM_ACTIONS.length + 1 },
  });
  const run = await harness.startRun({ account, chainId, operationId: 'catalog-check', scope: 'read-only', purpose: 'mainnet-read' });
  let drifted = 0;
  try {
    for (const action of MOCK_REALM_ACTIONS) {
      // As the agent reads it: whole, by code.
      const output = await run.dispatch({ name: 'get_realm_info', input: { path: action.path } }, { forCode: true });
      const checked = checkRealmAction(action, output);
      if (!checked.ok) drifted++;
      console.log(`${checked.ok ? 'OK   ' : 'DRIFT'} ${action.id}: ${action.path}.${action.func}${checked.ok ? '' : `  ${checked.reason}`}`);
    }
  } finally {
    run.close();
  }
  console.log(drifted ? `\n${drifted} of ${MOCK_REALM_ACTIONS.length} actions drifted from the index.` : `\nAll ${MOCK_REALM_ACTIONS.length} actions match the index.`);
  if (drifted) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
