// Loss of pay (LOP), paid leave, the People-vs-Payroll comparison and the leave clean-up.
// LOP = absent days + unpaid leave; paid leave is not LOP; paid days = working days - LOP.
// Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  runPayrollMonth, runCodeNode, sampleMonth, novOf, personOf, payrollIdOf, mcp, evaluateExpression, nodeByName, SCHEDULED,
} from './harness.mjs';

const updateFor = (r, key) => r.updates.find((u) => u.json.employee_id === payrollIdOf(key))?.json;
const sentFor = (r, key) => r.sent.filter((s) => s.body.employee_id === payrollIdOf(key));

test('LOP = absent + unpaid leave: Employee C has 1 + 0.5 = 1.5 LOP days, so 18 paid days', async () => {
  const r = await runPayrollMonth();
  const c = updateFor(r, 'C');
  assert.equal(c.lop_days, 1.5);
  assert.equal(c.expected_paid_days, 18);
  const [sent] = sentFor(r, 'C');
  assert.deepEqual([sent.body.base_days, sent.body.working_days, sent.body.lop_days], [19.5, 19.5, 1.5]);
});

test('paid leave is not LOP: Employee D took 2 days of paid leave and keeps 19.5 paid days', async () => {
  const r = await runPayrollMonth();
  assert.equal(r.people.json.employees['employee.d@example.com'].leaveSummary.paidLeaveDays, 2);
  const d = updateFor(r, 'D');
  assert.equal(d.lop_days, 0);
  assert.equal(d.expected_paid_days, 19.5);
});

test('when People sends no LOPDays field, unpaid leave falls back to totalUnPaidOffDays', async () => {
  const fx = sampleMonth();
  const c = novOf(fx, 'C');
  delete c.LOPDays;
  assert.equal(c.totalUnPaidOffDays, 0.5);
  const r = await runPayrollMonth({ fx });
  assert.equal(updateFor(r, 'C').lop_days, 1.5);
});

test('Map to Payrun Fields rejects impossible day counts', async () => {
  const row = {
    employeeNumber: 'EMP-001', name: 'Employee A', email: 'employee.a@example.com', payrollId: 'PE-101',
    expectedWorkingDays: 19.5, fullMonthWorkingDays: 19.5, eligibleWorkingDays: 19.5, lopDays: 0,
    payMonth: '2026-11', eligibleFrom: '2026-11-01', eligibleTo: '2026-11-30',
  };
  const map = (r) => runCodeNode('code-map-to-payrun-fields.js', {
    nodes: {
      'Extract Payrun ID1': [{ json: { payroll_run_id: 'PR-2611' } }],
      'Code — Compare People vs Payroll (8 Checks)1': [{ json: { payrunUpdateData: [r] } }],
      'Code — Check Current-Month Hold': [{ json: { heldByEmployeeNumber: {}, heldByEmail: {} } }],
    },
  });
  assert.equal((await map(row)).length, 1);
  await assert.rejects(map({ ...row, lopDays: 20 }), /Invalid payroll day counts for Employee A/); // LOP > working
  await assert.rejects(map({ ...row, eligibleWorkingDays: 21 }), /Invalid payroll day counts/); // working > base
  await assert.rejects(map({ ...row, fullMonthWorkingDays: null }), /Invalid payroll day counts/); // no base
});

test('known limit: REVIEW_REQUIRED employee is still written', async () => {
  const r = await runPayrollMonth();
  const byNum = (n) => r.compare.json.employees.find((e) => e.employeeNumber === n);

  const a = byNum('EMP-001'); // People "0000 1111 2222", Payroll "000011112222"
  assert.equal(a.commonData.bankAccountNumber.status, 'MATCH');
  assert.equal(a.reconciliation.status, 'MATCHED');

  const f = byNum('EMP-006'); // Payroll has a different account
  assert.equal(f.commonData.bankAccountNumber.status, 'MISMATCH');
  assert.equal(f.reconciliation.status, 'REVIEW_REQUIRED');
  assert.equal(r.compare.json.status, 'REVIEW_REQUIRED');

  // Employee E is in Payroll but filtered out of People (Office Z): reported, never written.
  assert.equal(byNum('EMP-005').reconciliation.status, 'MISSING_FROM_PEOPLE');
  assert.equal(updateFor(r, 'E'), undefined);

  // ...and the run carries on: F is written and verified like everyone else.
  assert.equal(sentFor(r, 'F').length, 1);
  assert.equal(r.verify.status, 'VERIFIED');
});

test('known limit: one cancel call per leave date', async () => {
  const fx = sampleMonth();
  const out = await runCodeNode('extract-leave-pkids.js', { now: SCHEDULED, input: [mcp(fx.pendingLeaves)] });
  // LV-1: requested 20 Nov, 3 days -> 3 items. LV-3: requested 28 Nov, no Days map -> 1 item.
  // LV-2 (requested 2 Dec) and LV-4 (approved) are left alone.
  assert.deepEqual(out.map((o) => `${o.json.record_id} ${o.json.leave_date}`), [
    'LV-1 25-Nov-2026', 'LV-1 26-Nov-2026', 'LV-1 27-Nov-2026', 'LV-3 30-Nov-2026',
  ]);
  // Every item becomes one cancel call for the whole application, so LV-1 is cancelled three times.
  const body = nodeByName('Cancel Pending Approval Leaves').parameters.parameters.value.body;
  const urls = out.map((o) => evaluateExpression(body, { json: o.json }).arguments.INVOKE_URL);
  assert.deepEqual(urls.filter((u) => u.endsWith('/LV-1')).length, 3);
});

test('known limit: no pending leave still sends one cancel call', async () => {
  const out = await runCodeNode('extract-leave-pkids.js', { now: SCHEDULED, input: [mcp({ response: { result: { records: {} } } })] });
  assert.deepEqual(out, []);
  // The node has "Always Output Data" on, so n8n passes one empty item downstream instead of none.
  assert.equal(nodeByName('Extract Leave pkids1').alwaysOutputData, true);
  const body = nodeByName('Cancel Pending Approval Leaves').parameters.parameters.value.body;
  assert.equal(evaluateExpression(body, { json: {} }).arguments.INVOKE_URL, '/api/v2/leavetracker/leaves/records/cancel/undefined');
});

test('known limit: employee who left in the payroll month is filtered out', async () => {
  const fx = sampleMonth();
  Object.assign(personOf(fx, 'D'), { Employeestatus: 'Resigned', Dateofexit: '20-Nov-2026' });
  const r = await runPayrollMonth({ fx });
  assert.equal(r.filtered.some((i) => i.json.EmployeeID === 'EMP-004'), false);
  assert.equal(updateFor(r, 'D'), undefined);
  assert.equal(r.compare.json.employees.find((e) => e.employeeNumber === 'EMP-004').reconciliation.status, 'MISSING_FROM_PEOPLE');
});

test('known limit: Payroll employee without an employee number is not written', async () => {
  const fx = sampleMonth();
  const F = payrollIdOf('F');
  for (const part of ['get_employee', 'salary', 'statutory']) fx.payrollDetails[F][part].employee.employee_number = '';
  fx.payrollEmployees.employees.find((e) => e.employee_id === F).employee_number = '';
  const r = await runPayrollMonth({ fx });
  // The Payroll snapshot keeps F under its Payroll id, but the set the comparison reads is keyed by number.
  assert.equal(r.payrollSnapshot.json.employeesByPayrollId[F].employeeNumber, '');
  assert.equal(r.payrollSnapshot.json.diagnostics.employeesWithoutEmployeeNumber, 1);
  assert.equal(Object.values(r.payrollSnapshot.json.employees).some((e) => e.payrollId === F), false);
  assert.equal(r.compare.json.employees.find((e) => e.employeeNumber === 'EMP-006').reconciliation.status, 'MISSING_FROM_PAYROLL');
  assert.equal(updateFor(r, 'F'), undefined);
  assert.deepEqual([r.verify.status, r.verify.employeesChecked], ['VERIFIED', 4]);
});
