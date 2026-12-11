// The retry chain on all 17 MCP calls: "<node> - Retry" (Code) -> "Retries Exhausted?" (IF)
// -> "Wait 30s" (waits $json.__waitSeconds) -> back into the MCP node, or "Stop and Error".
// This sits on top of each MCP node's own 3 tries, 5 s apart.
// Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { runRetryChain, loadNode, workflow, nodeByName } from './harness.mjs';

const FILE = 'retry-update-payrun-employee1.js';

test('MCP retry template: normal errors wait 30/30/30 s, rate limits 30 s/2 min/30 min/1 h, then give up; all 17 copies are the same code', async () => {
  const normal = await runRetryChain(FILE, { error: { message: 'Service unavailable' } });
  assert.deepEqual(normal.waits, [30, 30, 30]);
  assert.match(normal.giveUp, /^Node "MCP — Update Payrun Employee1" still failing after 3 retries \(30s apart\): Service unavailable \| input: /);

  for (const message of ['Request failed with status code 429', 'Too many requests', 'Rate limit reached', 'Quota exceeded']) {
    const rl = await runRetryChain(FILE, { error: { message } });
    assert.deepEqual(rl.waits, [30, 120, 1800, 3600], message);
    assert.match(rl.giveUp, /still failing after 4 retries \(rate-limit backoff 30s\/2m\/30m\/1h\)/);
  }

  // The give-up message carries at most 300 characters of the failing input.
  const big = await runRetryChain(FILE, { error: { message: 'boom' }, original: { employee_id: 'PE-101', note: 'x'.repeat(1000) } });
  assert.ok(big.giveUp.split(' | input: ')[1].length <= 300);

  // Structure: 17 files, identical apart from NODE, PARENTS and the comment naming the node.
  const files = readdirSync(new URL('../src/', import.meta.url)).filter((f) => f.startsWith('retry-'));
  assert.equal(files.length, 17);
  const template = (f) => {
    const src = loadNode(f);
    const node = JSON.parse(src.match(/const NODE = (".*");/)[1]);
    return { node, header: src.split('\n')[0], body: src.split(node).join('<NODE>').replace(/const PARENTS = .*;/, 'const PARENTS = <PARENTS>;').split('\n').slice(1).join('\n') };
  };
  const all = files.map(template);
  for (const t of all) {
    assert.equal(t.body, all[0].body, t.node);
    assert.equal(t.header, `// n8n Code node: "${t.node} - Retry"`);
    // The MCP node's error output (main[1]) feeds this retry node, and its Wait uses __waitSeconds.
    assert.deepEqual(workflow.connections[t.node].main[1].map((c) => c.node), [`${t.node} - Retry`]);
    assert.equal(nodeByName(`${t.node} - Wait 30s`).parameters.amount, '={{ $json.__waitSeconds || 30 }}');
    assert.equal(nodeByName(t.node).retryOnFail, true);
    assert.deepEqual([nodeByName(t.node).maxTries, nodeByName(t.node).waitBetweenTries], [3, 5000]);
  }
});

test('known limit: retry count restarts when the error item has only {error}', async () => {
  // With the node's input carried on the error item, the counter climbs and the chain gives up:
  const full = await runRetryChain(FILE, { error: { message: 'Service unavailable' }, carry: 'full' });
  assert.ok(full.giveUp);
  // With a bare error item, the node restores the parent's item, which has no __retry:
  const bare = await runRetryChain(FILE, { error: { message: 'Service unavailable' }, carry: 'bare', limit: 12 });
  assert.equal(bare.giveUp, null);
  assert.deepEqual(bare.waits, Array(12).fill(30));
});

test('known limit: People and Cliq error loops have no retry counter', () => {
  const next = (n, out = 0) => (workflow.connections[n]?.main[out] ?? []).map((c) => c.node);
  // People employee list: error -> wait 30 s -> read token -> call again
  assert.deepEqual(next('Get Employee Details all1', 1), ['Wait13']);
  assert.deepEqual(next('Wait13'), ['people tokens2']);
  assert.deepEqual(next('people tokens2'), ['Get Employee Details all1']);
  assert.equal(nodeByName('Wait13').parameters.amount, 30);
  // Cliq alert: error -> wait 15 s -> read token -> post again
  assert.deepEqual(next('Cliq — Early-Month Hold Alert', 1), ['Wait — Cliq Token Refresh (15s)']);
  assert.deepEqual(next('Wait — Cliq Token Refresh (15s)'), ['cliq token']);
  assert.deepEqual(next('cliq token'), ['Cliq — Early-Month Hold Alert']);
  // Nothing in either loop counts attempts: only Wait and Data Table nodes sit between the calls.
  for (const n of ['Wait13', 'people tokens2', 'Wait — Cliq Token Refresh (15s)', 'cliq token']) {
    assert.match(nodeByName(n).type, /\.(wait|dataTable)$/, n);
  }
});
