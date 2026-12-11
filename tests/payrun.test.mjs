// Finding the draft pay run, writing the day counts, reading them back, retrying and stopping.
// Payroll here is the scripted fake in tests/harness.mjs (makePayroll); the nodes are real.
// Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  runPayrollMonth, runCodeNode, runRetryChain, runs, sampleMonth, makePayroll, payrollIdOf, novOf, mcp, nodeByName, workflow, SCHEDULED,
} from './harness.mjs';

const C = payrollIdOf('C');
const backoffs = (r) => r.waits.filter((w) => w.node === 'Wait — Retry Backoff').map((w) => w.seconds);

test('Select Monthly Draft picks the regular November draft, skipping the off-cycle draft and the paid October run', async () => {
  const fx = sampleMonth();
  const [found] = await runCodeNode('code-select-monthly-draft-payrun.js', { now: SCHEDULED, input: [mcp(fx.payruns)] });
  assert.deepEqual(found.json, { draftFound: true, payroll_run_id: 'PR-2611', pay_month: '2026-11' });

  const none = { ...fx.payruns, payroll_runs: fx.payruns.payroll_runs.filter((p) => p.payroll_run_id !== 'PR-2611') };
  const [missing] = await runCodeNode('code-select-monthly-draft-payrun.js', { now: SCHEDULED, input: [mcp(none)] });
  assert.deepEqual(missing.json, { draftFound: false, payroll_run_id: '', pay_month: '2026-11' });

  // No draft: the workflow creates one and waits 300 s for Zoho's sync to settle before writing.
  const r = await runPayrollMonth({ fx, payroll: makePayroll(fx, { payruns: none }) });
  assert.equal(r.payrun.json.payroll_run_id, 'PR-NEW');
  assert.deepEqual(r.waits[0], { node: 'Wait — Let New Payrun Sync Settle', seconds: 300 });
  assert.equal(r.verify.status, 'VERIFIED');
});

test('known limit: created draft for the wrong month stops the run', async () => {
  const fx = sampleMonth();
  const none = { ...fx.payruns, payroll_runs: [] };
  const payroll = makePayroll(fx, { payruns: none, createdStart: '2026-12-01' });
  await assert.rejects(runPayrollMonth({ fx, payroll }), /Created payrun is not the expected monthly draft/);
  assert.equal(payroll.calls.some((c) => c.tool === 'update_payrun_employee'), false);
  // create_payrun is called with the organisation only: no pay period is asked for.
  assert.equal(nodeByName('MCP — Create Missing Draft Payrun').parameters.parameters.value.query_params.replace(/\s/g, ''), '{"organization_id":"YOUR_ORG_ID"}');
});

test('a correct echo and correct paid days: VERIFIED, 5 employees checked, each written once, 15 s apart', async () => {
  const r = await runPayrollMonth();
  assert.deepEqual(r.verify, { status: 'VERIFIED', employeesChecked: 5, payroll_run_id: 'PR-2611' });
  assert.deepEqual(r.sent.map((s) => s.name), ['Employee A', 'Employee B', 'Employee C', 'Employee D', 'Employee F']);
  assert.deepEqual(r.waits.map((w) => w.seconds), [15, 15, 15, 15, 15]);
  assert.deepEqual(r.sent[1].path, { employee_id: 'PE-102', payroll_run_id: 'PR-2611' });
  assert.deepEqual(r.sent[1].body, { base_days: 19.5, benefits: [], deductions: [], earnings: [], employee_id: 'PE-102', lop_days: 0, taxes: [], working_days: 11 });
});

test('a stale echo is retried after 2, 10 and 30 minutes, then stops; if a retry fixes it, the latest run wins', async () => {
  const fx = sampleMonth();
  const err = await runPayrollMonth({ fx, payroll: makePayroll(fx, { staleWrites: { [C]: 4 } }) }).catch((e) => e);
  assert.match(err.message, /PAYROLL BASE\/WORKING\/LOP MISMATCH \(still wrong after 3 retries, waits 2m\/10m\/30m\)/);
  assert.match(err.message, /"employee":"Employee C"/);
  const r = err.run;
  assert.deepEqual(r.verifyPasses.map((v) => [v.status, v.retry_pass, v.wait_seconds]), [
    ['NEEDS_RETRY', 1, 120], ['NEEDS_RETRY', 2, 600], ['NEEDS_RETRY', 3, 1800],
  ]);
  assert.deepEqual(backoffs(r), [120, 600, 1800]);
  assert.equal(r.sent.filter((s) => s.body.employee_id === C).length, 4); // first write + 3 retries
  assert.equal(r.sent.filter((s) => s.body.employee_id !== C).length, 4); // the others once each

  const fx2 = sampleMonth();
  const ok = await runPayrollMonth({ fx: fx2, payroll: makePayroll(fx2, { staleWrites: { [C]: 1 } }) });
  assert.deepEqual(ok.verifyPasses.map((v) => v.status), ['NEEDS_RETRY', 'VERIFIED']);
  assert.deepEqual(backoffs(ok), [120]);
  assert.deepEqual(ok.sent.filter((s) => s.pass === 1).map((s) => s.name), ['Employee C']);
});

test('known limit: paid-days mismatch stops the run without undoing writes', async () => {
  const fx = sampleMonth();
  const D = payrollIdOf('D');
  const payroll = makePayroll(fx, { paidDaysOffset: { [D]: -0.5 } });
  const err = await runPayrollMonth({ fx, payroll }).catch((e) => e);
  assert.match(err.message, /PAYROLL PAID DAYS MISMATCH — saved Payroll values need review; this check does not undo updates/);
  assert.match(err.message, /"employee_id":"PE-104".*"expectedPaidDays":19.5,"actualPaidDays":19/);
  assert.equal(payroll.saved.size, 5); // all five writes stay in the draft
  assert.equal(payroll.calls.at(-1).tool, 'list_payrun_employees'); // no call after the read-back

  const fx2 = sampleMonth();
  await assert.rejects(
    runPayrollMonth({ fx: fx2, payroll: makePayroll(fx2, { hasMorePage: true }) }),
    /Payroll verification is incomplete: more employee pages exist/,
  );
});

test('known limit: verify retry pass re-writes without per-employee spacing', async () => {
  // "Wait — Retry Backoff" feeds the update node directly, not the one-at-a-time loop.
  assert.deepEqual(workflow.connections['Wait — Retry Backoff'].main[0].map((c) => c.node), ['MCP — Update Payrun Employee1']);
  const fx = sampleMonth();
  const r = await runPayrollMonth({ fx, payroll: makePayroll(fx, { staleWrites: { [C]: 1, [payrollIdOf('D')]: 1 } }) });
  assert.deepEqual(r.verifyPasses.map((v) => v.status), ['NEEDS_RETRY', 'VERIFIED']);
  assert.deepEqual(r.sent.filter((s) => s.pass === 1).map((s) => s.name), ['Employee C', 'Employee D']);
  // Five 15 s gaps in the first pass; then one 2 min backoff, both re-writes in one batch, one 15 s wait.
  assert.deepEqual(r.waits.map((w) => w.seconds), [15, 15, 15, 15, 15, 120, 15]);
});

test('known limit: stop messages include employee names', async () => {
  const fx = sampleMonth();
  novOf(fx, 'A').expectedWorkingDays = 19;
  assert.match((await runPayrollMonth({ fx }).catch((e) => e)).message, /Employee A, calendar=19.5, People=19/);

  const fx2 = sampleMonth();
  const stale = await runPayrollMonth({ fx: fx2, payroll: makePayroll(fx2, { staleWrites: { [C]: 4 } }) }).catch((e) => e);
  assert.match(stale.message, /"employee":"Employee C".*"lop_days":1.5/);

  const fx3 = sampleMonth();
  const paid = await runPayrollMonth({ fx: fx3, payroll: makePayroll(fx3, { paidDaysOffset: { [payrollIdOf('D')]: -0.5 } }) }).catch((e) => e);
  assert.match(paid.message, /"name":"Employee D"/);

  // A retry give-up message carries up to 300 characters of the failing item.
  const g = await runRetryChain('retry-update-payrun-employee1.js', {
    error: { message: 'boom' },
    original: { employee_id: 'PE-103', payroll_run_id: 'PR-2611', base_days: 19.5, working_days: 19.5, lop_days: 1.5, name: 'Employee C' },
  });
  assert.match(g.giveUp, /"name":"Employee C"/);
});

test('known limit: a call that fails once and then recovers hides the later runs from Verify and the Payroll snapshot', async () => {
  // Every MCP node has onError "continueErrorOutput". A run that still fails after the node's own
  // 3 tries sends its item to the error output, so that run's main output is empty; the retry chain
  // then feeds the item back and the node gets a new run. Both run-collecting loops stop at the
  // first run with no items. Modelled here as runs([...], [], [...]).
  for (const name of ['MCP — Update Payrun Employee1', 'Get Employee Payroll ID', 'MCP — Get Employee Salary (Payroll)1', 'MCP — Get Employee Statutory Details1']) {
    const n = nodeByName(name);
    assert.equal(n.onError, 'continueErrorOutput', name);
    assert.deepEqual(workflow.connections[name].main[1].map((c) => c.node), [`${name} - Retry`]);
  }

  // Verify: PE-102's write succeeded on its second try, after an empty (errored) run.
  const fx = sampleMonth();
  const payroll = makePayroll(fx);
  const echo = (key, working) => mcp(payroll.updatePayrunEmployee({}, { employee_id: payrollIdOf(key), base_days: 19.5, working_days: working, lop_days: 0 }));
  const sentA = { employee_id: 'PE-101', name: 'Employee A', base_days: 19.5, working_days: 19.5, lop_days: 0, expected_paid_days: 19.5 };
  const sentB = { employee_id: 'PE-102', name: 'Employee B', base_days: 19.5, working_days: 11, lop_days: 0, expected_paid_days: 11 };
  const [v] = await runCodeNode('code-verify-payroll-paid-days.js', {
    nodes: {
      'Code — Map to Payrun Fields1': [{ json: sentA }, { json: sentB }],
      'MCP — Update Payrun Employee1': runs([echo('A', 19.5)], [], [echo('B', 11)]),
      'Extract Payrun ID1': [{ json: { payroll_run_id: 'PR-2611' } }],
    },
    input: [mcp(payroll.listPayrunEmployees('PR-2611'))],
  });
  assert.equal(v.json.status, 'NEEDS_RETRY');
  assert.deepEqual(v.json.writeMismatches.map((m) => m.employee_id), ['PE-102']); // its correct echo is never read
  assert.equal(v.json.wait_seconds, 120);

  // Payroll snapshot: the employee whose calls ran after the empty run drops out.
  const d = fx.payrollDetails;
  const [snap] = await runCodeNode('code-build-payroll-snapshot.js', {
    nodes: {
      'Get Employee Payroll ID': runs([mcp(d['PE-101'].get_employee)], [], [mcp(d['PE-102'].get_employee)]),
      'MCP — Get Employee Salary (Payroll)1': runs([mcp(d['PE-101'].salary)], [], [mcp(d['PE-102'].salary)]),
      'MCP — Get Employee Statutory Details1': runs([mcp(d['PE-101'].statutory)], [], [mcp(d['PE-102'].statutory)]),
    },
  });
  assert.deepEqual(Object.keys(snap.json.employeesByPayrollId), ['PE-101']);
});
