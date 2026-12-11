// How much data the workflow asks Zoho for, and which of it is read.
// Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { buildPeopleSnapshot, sampleMonth, calOf, novOf, mcp, runs, nodeByName, loadNode, workflow } from './harness.mjs';

const value = (node) => nodeByName(node).parameters.parameters.value;

test('known limit: list calls use fixed page sizes', () => {
  const q = Object.fromEntries(nodeByName('Get Employee Details all1').parameters.queryParameters.parameters.map((p) => [p.name, p.value]));
  assert.deepEqual(q, { sIndex: '1', limit: '200' });
  for (const n of ['Get Peopel Pending Leave Approvals', 'Fetch Approved Leave Records']) {
    assert.match(value(n).body, /"limit": 200,\s*"startIndex": 0/, n);
  }
  assert.match(value('MCP — List All Employees (Payroll)1').query_params, /"per_page": 0/);
  for (const n of ['MCP — Get Attendance Summary1', 'GetCurrentMonthAttendanceSummary', 'MCP — Get Holiday List1', 'MCP — Get Employee Shift Details1']) {
    assert.doesNotMatch(value(n).body, /sIndex|startIndex|page/, n);
  }
  for (const n of ['MCP — Reuse Draft Payrun1', 'MCP — Update Payrun Employee2']) { // list_payruns
    assert.equal(value(n).query_params.replace(/\s/g, ''), '{"organization_id":"YOUR_ORG_ID"}', n);
  }
});

test('known limit: org-wide People calls repeat once per employee', async () => {
  // The attendance, holiday and shift calls sit inside the per-employee loop (Loop Over Items1).
  assert.deepEqual(workflow.connections['Loop Over Items1'].main[1].map((c) => c.node), ['MCP — Get Attendance Summary1']);

  // Two runs with different data: the snapshot uses the last one.
  const fx = sampleMonth();
  const older = structuredClone(fx.attendanceNov);
  novOf({ attendanceNov: older }, 'C').absentDays = 5;
  const lastWins = await buildPeopleSnapshot(fx, { attendanceRuns: runs([mcp(older)], [mcp(fx.attendanceNov)]) });
  assert.equal(lastWins.snapshot.employees['employee.c@example.com'].attendanceSummary.absentDays, 1);
  const firstIgnored = await buildPeopleSnapshot(fx, { attendanceRuns: runs([mcp(fx.attendanceNov)], [mcp(older)]) });
  assert.equal(firstIgnored.snapshot.employees['employee.c@example.com'].attendanceSummary.absentDays, 5);
  assert.equal(calOf(firstIgnored.snapshot, 'C').fullMonthWorkingDays, 19.5);

  // "Fetch Approved Leave Records" only feeds its throttle Wait, and no Code node reads it
  // (apart from its own retry node).
  assert.deepEqual(workflow.connections['Fetch Approved Leave Records'].main[0].map((c) => c.node), ['Wait — Throttle Leave Records Fetch']);
  const readers = readdirSync(new URL('../src/', import.meta.url))
    .filter((f) => loadNode(f).includes("'Fetch Approved Leave Records'") || loadNode(f).includes('"Fetch Approved Leave Records"'));
  assert.deepEqual(readers, ['retry-fetch-approved-leave-records.js']);

  // The read-back nodes after the write loop run once per item they receive (none is Execute Once).
  assert.deepEqual(workflow.connections['Loop Over Items3'].main[0].map((c) => c.node), ['MCP — Get Payrun (Verify)1']);
  for (const n of ['MCP — Get Payrun (Verify)1', 'MCP — Update Payrun Employee2', 'MCP — List Payrun Employees (Verify Count)1']) {
    assert.notEqual(nodeByName(n).executeOnce, true, n);
  }
});
