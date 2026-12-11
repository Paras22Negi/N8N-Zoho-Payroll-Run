// The files in src/ are what the tests run; workflows/payroll-run.json is what n8n imports.
// This checks that the two copies of every Code node are the same.
// Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { loadNode, workflow } from './harness.mjs';

test('every src/*.js file equals its Code node jsCode in workflows/payroll-run.json', () => {
  const files = readdirSync(new URL('../src/', import.meta.url)).filter((f) => f.endsWith('.js'));
  const codeNodes = workflow.nodes.filter((n) => n.type === 'n8n-nodes-base.code');
  assert.equal(codeNodes.length, 30);
  assert.equal(files.length, 30);

  const byHeader = new Map(files.map((f) => [loadNode(f).split('\n', 1)[0], f]));
  const unmatched = new Set(files);
  for (const node of codeNodes) {
    const header = `// n8n Code node: "${node.name}"`;
    const file = byHeader.get(header);
    assert.ok(file, `no src file for Code node "${node.name}"`);
    assert.equal(loadNode(file), `${header}\n${node.parameters.jsCode}\n`, `${file} differs from "${node.name}"`);
    unmatched.delete(file);
  }
  assert.deepEqual([...unmatched], []);
});
