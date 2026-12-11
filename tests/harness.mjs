// Runs the workflow's own Code-node source files (src/*.js) outside n8n.
//
// n8n wraps each Code node in an async function and gives it `$`, `$input`, `items`, `$items`,
// `DateTime` (Luxon) and the JavaScript `Date`. This file provides stand-ins for those, loads each
// file unchanged, and calls it. Nothing here talks to Zoho, n8n or any network service.
//
// Clocks. The n8n server clock is UTC; the workflow's timezone setting is Asia/Kolkata (IST).
//   - `Date` is a subclass of the real Date whose no-argument constructor and Date.now() return a
//     frozen test clock. process.env.TZ is pinned to UTC below, so `new Date().getMonth()` in a node
//     reads the month the way the n8n server does.
//   - `DateTime` is tests/luxon-shim.mjs with its default zone set to Asia/Kolkata, the way n8n sets
//     Luxon to the workflow timezone, and with the same frozen clock.
//
// Re-implemented here (glue, not workflow logic). Everything else is the workflow's real code or
// the real expressions read from workflows/payroll-run.json:
//   1. n8n's data access: `$('Node').all(branch, run)`, `.first()`, `.last()`, `.item`, and
//      `$items(node, branch, run)`. A node can have several runs; with no run index the last run is
//      used, and asking for a run that does not exist (or a node that never ran) throws, as in n8n.
//      A run whose item went to the error output is modelled as [] (main[0] empty).
//   2. n8n expression rendering: `={{ js }}` and `={ ... "{{ js }}" ... }` templates are evaluated as
//      plain JavaScript with `$json`, `$` and `DateTime`. n8n's expression extensions are not provided
//      (none of the expressions used here need them).
//   3. The MCP Client output envelope: `{ content: [{ type: 'text', text }], structuredContent: { data } }`.
//   4. The IF nodes: "If — Monthly Draft Exists" (draftFound is true), "If — Needs Retry"
//      (status equals NEEDS_RETRY) and "If — Any Employees On Hold" (heldCount > 0), plus the 17
//      "<node> - Retries Exhausted?" IFs, which runRetryChain models as `__give_up === true`.
//   5. The order runPayrollMonth() runs nodes in, taken from the workflow's connections:
//        - the first stage (pending-leave fetch and cancel, People token read, Get Employee Details
//          all1, Fetch Approved Leave Records) is not run; the People employee list is given to the
//          filter directly. Extract Leave pkids1 is tested on its own;
//        - a node whose input has no items does not run, so that branch ends there;
//        - the People org-wide calls (attendance, holidays, shifts) are given once; live, they run
//          once per employee and the snapshot reads only the last run;
//        - the Payroll detail calls run once per employee (one run each);
//        - "MCP — Update Payrun Employee1" runs once per employee (15 s apart), then once per retry
//          pass with all the mismatched employees in that one run, followed by one 15 s wait;
//        - the three read-back MCP nodes before Verify are reduced to one list_payrun_employees call;
//        - "GetCurrentMonthAttendanceSummary" and "MCP — List All Employees (Payroll)1" are not run:
//          their fixture responses are passed straight to the next Code node;
//        - each MCP node's built-in retries (3 tries, 5 s apart) are not simulated; tests only check
//          those settings;
//        - "Code — Check Current-Month Hold" feeds two branches. Under execution order v1 the upper
//          branch on the canvas (the pay run) runs to its end before the lower one (the Cliq alert)
//          starts, so the alert is rendered only after the pay-run branch ends without an error
//          (after verification, or straight away when that branch writes no one). This is
//          read from the connections, node positions and settings; no execution log confirms it.
//   6. Zoho itself: makePayroll() is a scripted Zoho Payroll (update echo, pay-run lists, create).
//   7. Wait nodes are recorded in `run.waits`, not slept.
//   8. The error item a failing MCP node puts on its error output (runRetryChain). n8n's exact
//      shape is not reproduced; both possible shapes are offered.

import { readFileSync } from 'node:fs';
import { DateTime, Settings } from './luxon-shim.mjs';

process.env.TZ = 'UTC'; // the n8n server clock
Settings.defaultZone = 'Asia/Kolkata'; // the workflow timezone setting

// ---------------------------------------------------------------------------------------------
// Clock
// ---------------------------------------------------------------------------------------------
export const SCHEDULED = '2026-12-04T08:30:00Z'; // 4 Dec 2026, 14:00 IST: the schedule trigger time
export const MIDNIGHT_IST = '2026-11-30T19:00:00Z'; // 1 Dec 2026, 00:30 IST (still 30 Nov in UTC)

let frozenMs = Date.parse(SCHEDULED);
export function setClock(iso) {
  frozenMs = Date.parse(iso);
  if (!Number.isFinite(frozenMs)) throw new Error(`bad clock value ${iso}`);
}
Settings.now = () => frozenMs;

class FakeDate extends Date {
  constructor(...args) {
    if (args.length === 0) super(frozenMs);
    else super(...args);
  }
  static now() { return frozenMs; }
}

export { DateTime };

// ---------------------------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------------------------
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const sources = new Map();

export function loadNode(file) {
  if (!sources.has(file)) sources.set(file, readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'));
  return sources.get(file);
}

export function loadFixture(file) {
  return JSON.parse(readFileSync(new URL(`../fixtures/${file}`, import.meta.url), 'utf8'));
}

export const workflow = JSON.parse(readFileSync(new URL('../workflows/payroll-run.json', import.meta.url), 'utf8'));
export function nodeByName(name) {
  const n = workflow.nodes.find((x) => x.name === name);
  if (!n) throw new Error(`no node named "${name}" in workflows/payroll-run.json`);
  return n;
}

// ---------------------------------------------------------------------------------------------
// n8n data access (re-implemented piece 1)
// ---------------------------------------------------------------------------------------------
// `nodes` maps a node name to its output items (one run) or to runs([...], [...]) (several runs).
export const runs = (...list) => ({ __runs: list });

function makeDollar(nodes) {
  return (name) => {
    const pick = (branch = 0, run) => {
      const v = nodes[name];
      if (v === undefined) throw new Error(`Node "${name}" has not run (not provided to the harness)`);
      if (branch !== 0) throw new Error(`harness: output branch ${branch} of "${name}" is not modelled`);
      const list = v.__runs ?? [v];
      const i = run === undefined || run === -1 ? list.length - 1 : run;
      if (i < 0 || i >= list.length) throw new Error(`Run ${i} of node "${name}" not found`);
      return list[i];
    };
    return {
      all: (branch, run) => pick(branch, run),
      first: (branch, run) => pick(branch, run)[0],
      last: (branch, run) => { const a = pick(branch, run); return a[a.length - 1]; },
      get item() { return pick()[0]; },
    };
  };
}

export async function runCodeNode(file, { nodes = {}, input = [], now } = {}) {
  if (now) setClock(now);
  const $ = makeDollar(nodes);
  const $items = (name, branch, run) => $(name).all(branch, run);
  const $input = { all: () => input, first: () => input[0], last: () => input[input.length - 1], get item() { return input[0]; } };
  // n8n puts these names in the sandbox's context and runs the code inside its own function, so a
  // node may declare its own `const items` (the hold check does). The inner function keeps that legal.
  const fn = new AsyncFunction('$', '$input', 'items', '$items', 'DateTime', 'Date', `return (async () => {\n${loadNode(file)}\n})();`);
  return fn($, $input, input, $items, DateTime, FakeDate);
}

// ---------------------------------------------------------------------------------------------
// Expressions (re-implemented piece 2) and the MCP envelope (piece 3)
// ---------------------------------------------------------------------------------------------
export function evaluateExpression(value, { json = {}, nodes = {} } = {}) {
  if (typeof value !== 'string' || !value.startsWith('=')) return value;
  const src = value.slice(1);
  const $ = makeDollar(nodes);
  const run = (code) => new Function('$json', '$', 'DateTime', `return (${code});`)(json, $, DateTime);
  const whole = src.match(/^\s*\{\{([\s\S]*)\}\}\s*$/);
  if (whole && !/\}\}[\s\S]*\{\{/.test(src)) return run(whole[1]);
  return src.replace(/\{\{([\s\S]*?)\}\}/g, (_, code) => String(run(code)));
}

export const mcp = (data) => ({ json: { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: { data } } });

// The request body an MCP node sends, rendered from its expression in the workflow JSON.
export function mcpArguments(nodeName, json = {}) {
  const v = nodeByName(nodeName).parameters.parameters.value;
  const out = {};
  for (const [k, expr] of Object.entries(v)) {
    const r = evaluateExpression(expr, { json });
    out[k] = typeof r === 'string' ? JSON.parse(r) : r;
  }
  return out;
}

const CLIQ_TEXT = nodeByName('Cliq — Early-Month Hold Alert').parameters.bodyParameters.parameters.find((p) => p.name === 'text').value;
export const renderCliqMessage = (holdItem) => evaluateExpression(CLIQ_TEXT, { nodes: { 'Code — Check Current-Month Hold': [holdItem] } });

const UPDATE = nodeByName('MCP — Update Payrun Employee1').parameters.parameters.value;

// ---------------------------------------------------------------------------------------------
// Sample data
// ---------------------------------------------------------------------------------------------
export function sampleMonth() {
  return {
    peopleEmployees: loadFixture('people-employees.json'),
    attendanceNov: loadFixture('attendance-nov.json'),
    attendanceDec: loadFixture('attendance-dec-to-date.json'),
    shiftsNov: loadFixture('shifts-nov.json'),
    holidaysNov: loadFixture('holidays-nov.json'),
    pendingLeaves: loadFixture('pending-leaves.json'),
    payrollEmployees: loadFixture('payroll-employees.json'),
    payrollDetails: loadFixture('payroll-details.json'),
    payruns: loadFixture('payruns.json'),
    payrunEmployees: loadFixture('payrun-employees.json'),
  };
}

// Small accessors so tests can edit one employee's record: key is 'A'..'F'.
const num = (key) => `EMP-00${'ABCDEF'.indexOf(key) + 1}`;
export const personOf = (fx, key) => fx.peopleEmployees.response.result.map((g) => Object.values(g)[0][0]).find((p) => p.EmployeeID === num(key));
export const novOf = (fx, key) => fx.attendanceNov.summaryReport.find((r) => r.employeeId === num(key));
export const decOf = (fx, key) => fx.attendanceDec.summaryReport.find((r) => r.employeeId === num(key));
export const shiftsOf = (fx, key) => fx.shiftsNov.data.find((r) => r.empid === num(key)).shiftList;
export const payrollIdOf = (key) => `PE-10${'ABCDEF'.indexOf(key) + 1}`;

// Filter + People snapshot only (the calendar and leave maths).
export async function buildPeopleSnapshot(fx = sampleMonth(), { now = SCHEDULED, attendanceRuns } = {}) {
  setClock(now);
  const filtered = await runCodeNode('location-and-status-filter.js', { input: [{ json: fx.peopleEmployees }] });
  const [snap] = await runCodeNode('code-build-people-snapshot.js', {
    nodes: {
      'Location and Status Filter for Employee': filtered,
      'MCP — Get Attendance Summary1': attendanceRuns ?? [mcp(fx.attendanceNov)],
      'MCP — Get Holiday List1': [mcp(fx.holidaysNov)],
      'MCP — Get Employee Shift Details1': [mcp(fx.shiftsNov)],
    },
  });
  return { filtered, snapshot: snap.json, item: snap };
}
export const calOf = (snapshot, key) => snapshot.employees[`employee.${key.toLowerCase()}@example.com`]?.payrollCalendar;

// ---------------------------------------------------------------------------------------------
// Scripted Zoho Payroll (re-implemented piece 6)
// ---------------------------------------------------------------------------------------------
//   staleWrites    { [payrollId]: n }  the first n updates of that employee echo stale values
//                  (what Zoho's own People-Payroll sync had there), not what was sent
//   paidDaysOffset { [payrollId]: x }  list_payrun_employees reports paid_days off by x
//   hasMorePage    list_payrun_employees says more pages exist
//   payruns        list_payruns response (default fixtures/payruns.json)
//   createdStart   pay_period_start_date of a pay run created by create_payrun (default: payroll month)
export const STALE_ECHO = { base_days: 30, working_days: 30, lop_days: 0 };

export function makePayroll(fx = sampleMonth(), { staleWrites = {}, paidDaysOffset = {}, hasMorePage = false, payruns, createdStart } = {}) {
  const saved = new Map();
  const writes = new Map();
  const calls = [];
  return {
    calls,
    saved,
    details(id) { calls.push({ tool: 'get_employee + salary + statutory', id }); return fx.payrollDetails[id]; },
    listPayruns() { calls.push({ tool: 'list_payruns' }); return payruns ?? fx.payruns; },
    createPayrun() {
      calls.push({ tool: 'create_payrun' });
      const start = createdStart ?? `${DateTime.now().minus({ months: 1 }).toFormat('yyyy-MM')}-01`;
      return { code: 0, message: 'Pay run created', payroll_run: { payroll_run_id: 'PR-NEW', type: 'regular', status: 'draft', pay_period_start_date: start } };
    },
    updatePayrunEmployee(path, body) {
      calls.push({ tool: 'update_payrun_employee', path, body });
      const id = String(body.employee_id);
      const n = writes.get(id) ?? 0;
      writes.set(id, n + 1);
      const values = n < (staleWrites[id] ?? 0)
        ? { ...STALE_ECHO }
        : { base_days: body.base_days, working_days: body.working_days, lop_days: body.lop_days };
      saved.set(id, values);
      return { code: 0, message: 'Employee details have been updated.', employee: { employee_id: id, ...values } };
    },
    listPayrunEmployees(payrollRunId) {
      calls.push({ tool: 'list_payrun_employees', payrollRunId });
      const employees = fx.payrunEmployees.employees
        .filter((e) => saved.has(e.employee_id))
        .map((e) => {
          const s = saved.get(e.employee_id);
          return { ...e, ...s, paid_days: s.working_days - s.lop_days + (paidDaysOffset[e.employee_id] ?? 0) };
        });
      return { code: 0, message: 'success', employees, page_context: { ...fx.payrunEmployees.page_context, has_more_page: hasMorePage } };
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The monthly run, node by node (order: re-implemented piece 5)
// ---------------------------------------------------------------------------------------------
export async function runPayrollMonth({ fx = sampleMonth(), now = SCHEDULED, payroll } = {}) {
  setClock(now);
  payroll ??= makePayroll(fx);
  const r = { now, payroll, waits: [], sent: [], verifyPasses: [], cliq: { posted: false, text: null, reason: '' } };

  // People: employees -> filter -> (org-wide attendance, holidays, shifts) -> snapshot
  r.filtered = await runCodeNode('location-and-status-filter.js', { input: [{ json: fx.peopleEmployees }] });
  if (!r.filtered.length) return stopped(r, 'Location and Status Filter for Employee');
  [r.people] = await runCodeNode('code-build-people-snapshot.js', {
    nodes: {
      'Location and Status Filter for Employee': r.filtered,
      'MCP — Get Attendance Summary1': [mcp(fx.attendanceNov)],
      'MCP — Get Holiday List1': [mcp(fx.holidaysNov)],
      'MCP — Get Employee Shift Details1': [mcp(fx.shiftsNov)],
    },
  });

  // Payroll: list -> splitter -> per employee get_employee / salary / statutory -> snapshot
  r.payrollIds = await runCodeNode('payroll-employee-splitter.js', { input: [mcp(fx.payrollEmployees)] });
  if (!r.payrollIds.length) return stopped(r, 'Payroll Employee Splitter1');
  const basic = [];
  const salary = [];
  const statutory = [];
  for (const it of r.payrollIds) {
    const d = payroll.details(it.json.employee_id);
    basic.push([mcp(d.get_employee)]);
    salary.push([mcp(d.salary)]);
    statutory.push([mcp(d.statutory)]);
  }
  [r.payrollSnapshot] = await runCodeNode('code-build-payroll-snapshot.js', {
    nodes: {
      'Get Employee Payroll ID': runs(...basic),
      'MCP — Get Employee Salary (Payroll)1': runs(...salary),
      'MCP — Get Employee Statutory Details1': runs(...statutory),
    },
  });

  // Compare (8 checks) -> current-month attendance -> hold check
  [r.compare] = await runCodeNode('code-compare-people-vs-payroll.js', {
    nodes: { 'Code — Build People Snapshot': [r.people], 'Code — Build Payroll Snapshot Object1': [r.payrollSnapshot] },
  });
  [r.hold] = await runCodeNode('code-check-current-month-hold.js', {
    nodes: { 'Code — Build People Snapshot': [r.people] },
    input: [mcp(fx.attendanceDec)],
  });

  // Upper branch: the pay run. It runs to its end before the alert branch starts.
  try {
    await payRunBranch(r, payroll);
  } catch (e) {
    r.error = e;
    r.cliq.reason = 'not sent: the run stopped in the pay-run branch, so the alert branch never started';
    e.run = r;
    throw e;
  }

  // Lower branch: If — Any Employees On Hold -> cliq token -> Cliq — Early-Month Hold Alert
  if (r.hold.json.heldCount > 0) {
    r.cliq = { posted: true, text: renderCliqMessage(r.hold), reason: 'posted after the pay-run branch finished' };
  } else {
    r.cliq.reason = 'not sent: nobody held (If — Any Employees On Hold is false)';
  }
  return r;
}

function stopped(r, node) {
  r.stoppedAfter = node;
  r.cliq.reason = `not sent: "${node}" returned no items, so nothing after it ran`;
  return r;
}

async function payRunBranch(r, payroll) {
  [r.draft] = await runCodeNode('code-select-monthly-draft-payrun.js', { input: [mcp(payroll.listPayruns())] });
  let extractInput = r.draft;
  if (r.draft.json.draftFound !== true) {
    r.created = payroll.createPayrun();
    r.waits.push({ node: 'Wait — Let New Payrun Sync Settle', seconds: 300 });
    extractInput = mcp(r.created);
  }
  [r.payrun] = await runCodeNode('extract-payrun-id.js', { input: [extractInput] });

  r.dateRange = await runCodeNode('prepare-attendance-date-range.js', { nodes: { 'Code — Build People Snapshot': [r.people] } });
  if (!r.dateRange.length) { r.stoppedAfter = 'Prepare Attendance Date Range1'; return; }

  r.updates = await runCodeNode('code-map-to-payrun-fields.js', {
    nodes: {
      'Extract Payrun ID1': [r.payrun],
      'Code — Compare People vs Payroll (8 Checks)1': [r.compare],
      'Code — Check Current-Month Hold': [r.hold],
    },
  });
  if (!r.updates.length) { r.stoppedAfter = 'Code — Map to Payrun Fields1'; return; }

  const updateRuns = [];
  const expandRuns = [];
  let pass = 0;
  const send = (items) => {
    updateRuns.push(items.map((it) => {
      const path = evaluateExpression(UPDATE.path_variables, { json: it.json });
      const body = evaluateExpression(UPDATE.body, { json: it.json });
      r.sent.push({ pass, name: it.json.name, path, body });
      return mcp(payroll.updatePayrunEmployee(path, body));
    }));
  };

  // Loop Over Items3: one employee per run, then "Wait — Throttle Payrun Update" (15 s)
  for (const it of r.updates) {
    send([it]);
    r.waits.push({ node: 'Wait — Throttle Payrun Update', seconds: 15 });
  }

  for (;;) {
    // Live, "MCP — Get Payrun (Verify)1", "MCP — Update Payrun Employee2" (list_payruns) and
    // "MCP — List Payrun Employees (Verify Count)1" run here, once per item they receive. Verify reads
    // only the first item of the last one, so one list_payrun_employees response is given.
    const listed = payroll.listPayrunEmployees(r.payrun.json.payroll_run_id);
    const [v] = await runCodeNode('code-verify-payroll-paid-days.js', {
      nodes: {
        'Code — Map to Payrun Fields1': r.updates,
        'MCP — Update Payrun Employee1': runs(...updateRuns),
        'Code — Expand Retry Payloads': runs(...expandRuns),
        'Extract Payrun ID1': [r.payrun],
      },
      input: [mcp(listed)],
    });
    r.verifyPasses.push(v.json);
    if (v.json.status !== 'NEEDS_RETRY') { r.verify = v.json; return; } // false output of If — Needs Retry: not connected
    const expanded = await runCodeNode('code-expand-retry-payloads.js', { input: [v] });
    expandRuns.push(expanded);
    r.waits.push({ node: 'Wait — Retry Backoff', seconds: expanded[0].json.__waitSeconds });
    pass++;
    send(expanded); // Wait — Retry Backoff -> MCP — Update Payrun Employee1 with all of them in one run
    r.waits.push({ node: 'Wait — Throttle Payrun Update', seconds: 15 }); // once, after the batch
  }
}

// ---------------------------------------------------------------------------------------------
// MCP retry chain: "<node> - Retry" -> "Retries Exhausted?" -> Wait -> <node> (piece 8)
// ---------------------------------------------------------------------------------------------
// Feeds the retry Code node the error item, then feeds its output back as the next failure, until
// it gives up (or `limit` attempts). `carry`:
//   'full'  the error item is the node's input json plus `error` (the counter travels with it)
//   'bare'  the error item is only `{ error, __retry }`
export async function runRetryChain(file, { error, original = { employee_id: 'PE-101' }, parents, carry = 'full', limit = 12 }) {
  const parentName = JSON.parse(loadNode(file).match(/const PARENTS = (\[.*\]);/)[1])[0];
  const nodes = { [parentName]: parents ?? [{ json: original }] };
  const waits = [];
  let item = carry === 'full' ? { json: { ...original, error } } : { json: { error } };
  for (let i = 0; i < limit; i++) {
    const [out] = await runCodeNode(file, { nodes, input: [item] });
    if (out.json.__give_up === true) return { waits, giveUp: out.json.__error };
    waits.push(out.json.__waitSeconds);
    item = carry === 'full' ? { json: { ...out.json, error } } : { json: { error, __retry: out.json.__retry } };
  }
  return { waits, giveUp: null };
}
