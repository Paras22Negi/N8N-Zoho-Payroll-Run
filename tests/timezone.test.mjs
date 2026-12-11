// Which month is "the payroll month"? The n8n server clock is UTC; the workflow timezone is
// Asia/Kolkata (IST, UTC+5:30). Luxon `DateTime` in Code nodes and expressions follows the workflow
// timezone. Three nodes use the plain JavaScript `Date` and so read the server clock:
// "Location and Status Filter for Employee", "Payroll Employee Splitter1" and "Extract Leave pkids1".
// Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  runPayrollMonth, buildPeopleSnapshot, runCodeNode, sampleMonth, personOf, calOf, mcp, mcpArguments, setClock,
  DateTime, SCHEDULED, MIDNIGHT_IST, payrollIdOf,
} from './harness.mjs';

const args = (node) => mcpArguments(node).body.arguments;

test('at the scheduled time (4 Dec 2026, 14:00 IST) every node agrees the payroll month is 2026-11', async () => {
  const r = await runPayrollMonth({ now: SCHEDULED });
  assert.equal(calOf(r.people.json, 'A').payMonth, '2026-11');
  assert.equal(r.draft.json.pay_month, '2026-11');
  assert.ok(r.updates.every((u) => u.json.pay_month === '2026-11'));
  assert.deepEqual([r.dateRange[0].json.fromDate, r.dateRange[0].json.toDate], ['01-Nov-2026', '30-Nov-2026']);

  // The MCP request bodies, rendered from the expressions in the workflow JSON:
  setClock(SCHEDULED);
  assert.deepEqual([args('MCP — Get Attendance Summary1').startDate, args('MCP — Get Attendance Summary1').endDate], ['01-Nov-2026', '30-Nov-2026']);
  assert.deepEqual([args('MCP — Get Holiday List1').from, args('MCP — Get Holiday List1').to], ['01-Nov-2026', '30-Nov-2026']);
  assert.deepEqual([args('MCP — Get Employee Shift Details1').sDate, args('MCP — Get Employee Shift Details1').eDate], ['01-Nov-2026', '30-Nov-2026']);
  assert.deepEqual([args('GetCurrentMonthAttendanceSummary').startDate, args('GetCurrentMonthAttendanceSummary').endDate], ['01-Dec-2026', '04-Dec-2026']);
  assert.deepEqual([args('Get Peopel Pending Leave Approvals').from, args('Get Peopel Pending Leave Approvals').to], ['05-Oct-2026', '04-Dec-2026']);

  // The server-clock nodes also see December as "this month": a 2 Dec joiner is left out by both.
  const fx = sampleMonth();
  personOf(fx, 'A').Dateofjoining = '02-Dec-2026';
  fx.payrollEmployees.employees[0].date_of_joining = '2026-12-02';
  const filtered = await runCodeNode('location-and-status-filter.js', { input: [{ json: fx.peopleEmployees }] });
  const split = await runCodeNode('payroll-employee-splitter.js', { input: [mcp(fx.payrollEmployees)] });
  assert.equal(filtered.some((i) => i.json.EmployeeID === 'EMP-001'), false);
  assert.equal(split.some((i) => i.json.employee_id === payrollIdOf('A')), false);
});

test('at 00:30 IST on 1 Dec (still 30 Nov in UTC) the IST nodes pick payroll month 2026-11, not 2026-10', async () => {
  const { snapshot } = await buildPeopleSnapshot(sampleMonth(), { now: MIDNIGHT_IST });
  assert.equal(calOf(snapshot, 'A').payMonth, '2026-11');
  assert.equal(calOf(snapshot, 'A').fullMonthWorkingDays, 19.5);

  const [draft] = await runCodeNode('code-select-monthly-draft-payrun.js', { now: MIDNIGHT_IST, input: [mcp(sampleMonth().payruns)] });
  assert.deepEqual([draft.json.pay_month, draft.json.payroll_run_id], ['2026-11', 'PR-2611']);
  assert.equal(args('MCP — Get Attendance Summary1').startDate, '01-Nov-2026');

  // The same instant read on the server's UTC clock would give October.
  assert.equal(DateTime.now().setZone('UTC').minus({ months: 1 }).toFormat('yyyy-MM'), '2026-10');
});

test('known limit: server-clock nodes see the previous month between 00:00 and 05:30 IST on the 1st', async () => {
  // Only matters for manual runs between 00:00 and 05:30 IST on the 1st of a month.
  const r = await runPayrollMonth({ now: MIDNIGHT_IST });
  assert.equal(calOf(r.people.json, 'A').payMonth, '2026-11'); // IST nodes: payroll month November
  // Location filter: Employee B joined 16 Nov = "this month" on the UTC clock -> filtered out.
  assert.equal(r.filtered.some((i) => i.json.EmployeeID === 'EMP-002'), false);
  // Payroll splitter: same rule on date_of_joining 2026-11-16.
  assert.equal(r.payrollIds.some((i) => i.json.employee_id === payrollIdOf('B')), false);
  assert.equal(r.updates.some((u) => u.json.employee_id === payrollIdOf('B')), false);
  assert.equal(r.verify.employeesChecked, 4);

  // Leave clean-up: "before this month" means before 1 Nov on the UTC clock, so pending leave
  // requested in November (LV-1 on 20 Nov, LV-3 on 28 Nov) is not cancelled at this instant.
  const leaves = await runCodeNode('extract-leave-pkids.js', { now: MIDNIGHT_IST, input: [mcp(sampleMonth().pendingLeaves)] });
  assert.deepEqual(leaves, []);
});
