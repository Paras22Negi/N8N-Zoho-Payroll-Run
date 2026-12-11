// The current-month hold check and the Cliq alert ("Withhold Salary").
// The workflow flags; a person withholds. Nothing here withholds, approves or pays anything.
// Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  runPayrollMonth, sampleMonth, decOf, payrollIdOf, makePayroll, renderCliqMessage, workflow, nodeByName,
} from './harness.mjs';

test('Employee C (absent on 2 Dec) is held; employees with 0 days are not; 0.5 day of unpaid leave alone is enough', async () => {
  const r = await runPayrollMonth();
  assert.equal(r.hold.json.heldCount, 1);
  assert.deepEqual(r.hold.json.heldEmployees.map((e) => [e.name, e.totalHoldDays]), [['Employee C', 1]]);

  const fx = sampleMonth();
  decOf(fx, 'D').LOPDays = 0.5;
  const r2 = await runPayrollMonth({ fx });
  const d = r2.hold.json.heldEmployees.find((e) => e.name === 'Employee D');
  assert.deepEqual([d.absentDays, d.unpaidLeaveDays, d.totalHoldDays], [0, 0.5, 0.5]);
});

test('an absent person outside the payroll population (Employee E, Office Z) is never reported as held', async () => {
  const r = await runPayrollMonth();
  assert.equal(decOf(sampleMonth(), 'E').absentDays, 2);
  assert.equal(r.hold.json.heldEmployees.some((e) => e.name === 'Employee E'), false);
  assert.equal(r.hold.json.heldByEmployeeNumber['EMP-005'], undefined);
});

test('a held employee is matched by email when the employee number differs', async () => {
  const fx = sampleMonth();
  decOf(fx, 'C').employeeId = 'EMP-0C3'; // attendance carries a different number, same email
  const r = await runPayrollMonth({ fx });
  assert.ok(r.hold.json.heldByEmail['employee.c@example.com']);
  assert.equal(r.hold.json.heldByEmployeeNumber['EMP-003'], undefined);
  assert.equal(r.updates.find((u) => u.json.employee_id === payrollIdOf('C')).json.held, true);
});

test('known limit: held employee is still written with full day counts', async () => {
  const r = await runPayrollMonth();
  const c = r.updates.find((u) => u.json.employee_id === payrollIdOf('C')).json;
  assert.equal(c.held, true);
  const sent = r.sent.filter((s) => s.body.employee_id === payrollIdOf('C'));
  assert.equal(sent.length, 1);
  // The request body has no hold field: only the three day counts and empty pay-component lists.
  assert.deepEqual(Object.keys(sent[0].body).sort(), ['base_days', 'benefits', 'deductions', 'earnings', 'employee_id', 'lop_days', 'taxes', 'working_days']);
  assert.deepEqual(r.payroll.saved.get(payrollIdOf('C')), { base_days: 19.5, working_days: 19.5, lop_days: 1.5 });
});

test('the Cliq message (expression copied from the workflow JSON) lists 1 held employee, the 01-Dec to 04-Dec window and the Withhold Salary step', async () => {
  const r = await runPayrollMonth();
  const text = renderCliqMessage(r.hold);
  assert.equal(r.cliq.text, text);
  assert.match(text, /PAYROLL HOLD/);
  assert.match(text, /The following 1 employee\(s\) had unpaid leave or were absent between 01-Dec-2026 and 04-Dec-2026/);
  assert.match(text, /use Withhold Salary/);
  assert.match(text, /This run still updates their pay run days normally/);
  assert.match(text, /^- Employee C \(EMP-003\): 1 day\(s\)$/m);
});

test('known limit: hold alert branch runs after the pay-run branch', async () => {
  // From the published workflow: one output feeds both branches, execution order is v1 (one branch
  // runs to its end before the next starts, topmost on the canvas first) and the pay-run branch is higher.
  assert.equal(workflow.settings.executionOrder, 'v1');
  const targets = workflow.connections['Code — Check Current-Month Hold'].main[0].map((c) => c.node).sort();
  assert.deepEqual(targets, ['If — Any Employees On Hold', 'MCP — Reuse Draft Payrun1']);
  const y = (n) => nodeByName(n).position[1];
  assert.ok(y('MCP — Reuse Draft Payrun1') < y('If — Any Employees On Hold'));
  // The pay-run branch ends at "If — Needs Retry"; its false output is not connected to anything.
  assert.equal(workflow.connections['If — Needs Retry'].main[1]?.length ?? 0, 0);

  // A run that verifies: alert after the writes. A run that stops in verification: no alert.
  const ok = await runPayrollMonth();
  assert.equal(ok.cliq.posted, true);
  const fx = sampleMonth();
  const err = await runPayrollMonth({ fx, payroll: makePayroll(fx, { staleWrites: { [payrollIdOf('A')]: 9 } }) }).catch((e) => e);
  assert.match(err.message, /PAYROLL BASE\/WORKING\/LOP MISMATCH/);
  assert.equal(err.run.hold.json.heldCount, 1);
  assert.equal(err.run.cliq.posted, false);
});
