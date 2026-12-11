// Zero employees and empty data: what is skipped silently and what stops the run.
// Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  runPayrollMonth, runCodeNode, sampleMonth, novOf, personOf, payrollIdOf, calOf, mcp, loadNode, workflow, SCHEDULED,
} from './harness.mjs';

test('an employee with 0 expected working days is skipped silently: no update is produced or sent', async () => {
  const fx = sampleMonth();
  novOf(fx, 'D').expectedWorkingDays = 0;
  const r = await runPayrollMonth({ fx });
  assert.equal(r.updates.some((u) => u.json.employee_id === payrollIdOf('D')), false);
  assert.equal(r.sent.some((s) => s.body.employee_id === payrollIdOf('D')), false);
  assert.equal(r.verify.status, 'VERIFIED');
  assert.equal(r.verify.employeesChecked, 4);
});

test('zero eligible employees: nothing is written; Map returns [] and Verify with no rows says VERIFIED, 0 checked', async () => {
  const fx = sampleMonth();
  for (const k of 'ABCDEF') personOf(fx, k).LocationName = 'Office Z';
  // Live, the filter returning no items ends the run there: n8n does not run nodes with no input.
  const r = await runPayrollMonth({ fx });
  assert.equal(r.stoppedAfter, 'Location and Status Filter for Employee');
  assert.equal(r.payroll.calls.length, 0);

  // The two nodes on their own, as if they had been reached with no one to pay:
  const mapped = await runCodeNode('code-map-to-payrun-fields.js', {
    nodes: {
      'Extract Payrun ID1': [{ json: { payroll_run_id: 'PR-2611' } }],
      'Code — Compare People vs Payroll (8 Checks)1': [{ json: { payrunUpdateData: [] } }],
      'Code — Check Current-Month Hold': [{ json: { heldByEmployeeNumber: {}, heldByEmail: {} } }],
    },
  });
  assert.deepEqual(mapped, []);
  const [v] = await runCodeNode('code-verify-payroll-paid-days.js', {
    nodes: { 'Code — Map to Payrun Fields1': mapped, 'Extract Payrun ID1': [{ json: { payroll_run_id: 'PR-2611' } }] },
    input: [mcp({ code: 0, employees: [], page_context: { has_more_page: false } })],
  });
  assert.deepEqual(v.json, { status: 'VERIFIED', employeesChecked: 0, payroll_run_id: 'PR-2611' });
});

test('the hold check stops the run when current-month attendance is empty or has no summaryReport', async () => {
  const people = [{ json: { employees: {} } }];
  await assert.rejects(
    runCodeNode('code-check-current-month-hold.js', { now: SCHEDULED, nodes: { 'Code — Build People Snapshot': people }, input: [] }),
    /Current-month attendance summary returned no data — cannot safely determine payroll holds/,
  );
  await assert.rejects(
    runCodeNode('code-check-current-month-hold.js', { now: SCHEDULED, nodes: { 'Code — Build People Snapshot': people }, input: [mcp({ response: { result: [] } })] }),
    /had no summaryReport data — cannot safely determine payroll holds/,
  );
});

test('known limit: employee with no attendance record is skipped silently', async () => {
  const fx = sampleMonth();
  fx.attendanceNov.summaryReport = fx.attendanceNov.summaryReport.filter((row) => row.employeeId !== 'EMP-004');
  const r = await runPayrollMonth({ fx });
  assert.equal(r.people.json.diagnostics.attendanceMissing, 1);
  const d = calOf(r.people.json, 'D');
  assert.equal(d.expectedWorkingDays, 0); // no record -> 0, so the calendar checks do not run
  assert.equal(d.fullMonthWorkingDays, 19.5);
  assert.equal(r.updates.some((u) => u.json.employee_id === payrollIdOf('D')), false);
  assert.equal(r.sent.some((s) => s.body.employee_id === payrollIdOf('D')), false);
  assert.deepEqual([r.verify.status, r.verify.employeesChecked], ['VERIFIED', 4]); // no error anywhere
});

test('known limit: Prepare Attendance Date Range output is only a gate', async () => {
  // Map is wired after it but reads other nodes by name, never its input.
  assert.deepEqual(workflow.connections['Prepare Attendance Date Range1'].main[0].map((c) => c.node), ['Code — Map to Payrun Fields1']);
  assert.doesNotMatch(loadNode('code-map-to-payrun-fields.js'), /Prepare Attendance Date Range1|\$input|items/);

  // No snapshot employee with a joining date -> it outputs nothing -> nothing is written or verified.
  const fx = sampleMonth();
  for (const k of 'ABCDEF') personOf(fx, k).Dateofjoining = '';
  novOf(fx, 'B').expectedWorkingDays = 19.5; // without a joining date B is counted from the 1st
  const r = await runPayrollMonth({ fx });
  assert.deepEqual(r.dateRange, []);
  assert.equal(r.stoppedAfter, 'Prepare Attendance Date Range1');
  assert.equal(r.updates, undefined);
  assert.equal(r.payroll.calls.some((c) => c.tool === 'update_payrun_employee'), false);
  assert.equal(r.error, undefined);
  assert.equal(r.cliq.posted, true); // the alert branch still runs afterwards
});
