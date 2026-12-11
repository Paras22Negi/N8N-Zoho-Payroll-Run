// Runs the SAMPLE month (November 2026, fictional employees) through the workflow's own Code nodes
// and prints what the run would do: the day counts per employee, the exact update body sent to
// Zoho Payroll, the read-back verification, and the Cliq hold message. The update body and the Cliq
// message are rendered from the expressions copied verbatim from workflows/payroll-run.json
// ("MCP — Update Payrun Employee1" and "Cliq — Early-Month Hold Alert"). Zoho is the scripted fake
// in tests/harness.mjs; nothing is sent anywhere.
//
// Run: node scripts/demo.mjs              (all scenarios)
//      node scripts/demo.mjs stale-echo   (one)

import {
  runPayrollMonth, runCodeNode, sampleMonth, makePayroll, personOf, decOf, shiftsOf, payrollIdOf, mcp,
  DateTime, SCHEDULED, MIDNIGHT_IST,
} from '../tests/harness.mjs';

const noDecemberAbsence = (fx) => { for (const r of fx.attendanceDec.summaryReport) Object.assign(r, { absentDays: 0, LOPDays: 0, totalUnPaidOffDays: 0 }); };

const scenarios = {
  clean: ['Sample month, nobody absent so far in December: every value verifies, no hold alert', () => {
    const fx = sampleMonth();
    noDecemberAbsence(fx);
    return { fx };
  }],
  'half-day': ['How 19.5 base days come out of the shift calendar', () => {
    const fx = sampleMonth();
    noDecemberAbsence(fx);
    return { fx, focus: ['A'], calendar: true };
  }],
  'mid-month-joiner': ['Employee B joined on Mon 16 Nov: same base, fewer working days', () => {
    const fx = sampleMonth();
    noDecemberAbsence(fx);
    return { fx, focus: ['B'] };
  }],
  hold: ['Employee C was absent on 2 Dec: flagged in Cliq, still written with full day counts', () => ({ fx: sampleMonth() })],
  'stale-echo': ["Zoho keeps echoing old values for Employee C: retries after 2, 10, 30 min, then stops", () => {
    const fx = sampleMonth();
    return { fx, payroll: makePayroll(fx, { staleWrites: { [payrollIdOf('C')]: 4 } }) };
  }],
  'zero-employees': ['No one passes the location/status filter', () => {
    const fx = sampleMonth();
    for (const k of 'ABCDEF') personOf(fx, k).LocationName = 'Office Z';
    return { fx, zero: true };
  }],
  'midnight-ist': ['Manual run at 00:30 IST on 1 Dec (30 Nov 19:00 UTC on the server clock)', () => {
    const fx = sampleMonth();
    noDecemberAbsence(fx);
    return { fx, now: MIDNIGHT_IST };
  }],
};

const fmt = (n) => String(n).padEnd(8);
const ist = (iso) => DateTime.fromISO(iso).setZone('Asia/Kolkata').toFormat("dd-MMM-yyyy HH:mm 'IST'");

async function show(key, title, build) {
  const s = build();
  const now = s.now ?? SCHEDULED;
  console.log(`\n=== ${key}: ${title}`);
  console.log(`clock ${now} = ${ist(now)} | server clock UTC, workflow timezone Asia/Kolkata`);

  let r;
  let error = null;
  try {
    r = await runPayrollMonth({ fx: s.fx, now, payroll: s.payroll });
  } catch (e) {
    error = e;
    r = e.run;
  }
  if (!r) throw error;

  if (r.stoppedAfter) {
    console.log(`"${r.stoppedAfter}" returned no items, so n8n runs nothing after it: no pay run is touched, no Cliq message.`);
    if (s.zero) {
      // What the last two nodes would say if they were reached with no one to pay.
      const mapped = await runCodeNode('code-map-to-payrun-fields.js', {
        nodes: {
          'Extract Payrun ID1': [{ json: { payroll_run_id: 'PR-2611' } }],
          'Code — Compare People vs Payroll (8 Checks)1': [{ json: { payrunUpdateData: [] } }],
          'Code — Check Current-Month Hold': [{ json: { heldByEmployeeNumber: {}, heldByEmail: {} } }],
        },
      });
      const [v] = await runCodeNode('code-verify-payroll-paid-days.js', {
        nodes: { 'Code — Map to Payrun Fields1': mapped, 'Extract Payrun ID1': [{ json: { payroll_run_id: 'PR-2611' } }] },
        input: [mcp({ code: 0, employees: [], page_context: { has_more_page: false } })],
      });
      console.log(`Node by node: Map to Payrun Fields -> ${JSON.stringify(mapped)}; Verify -> ${JSON.stringify(v.json)}`);
    }
    return;
  }

  console.log(`payroll month ${r.draft.json.pay_month} | pay run ${r.payrun.json.payroll_run_id} (${r.draft.json.draftFound ? 'existing draft' : 'created'}) | People vs Payroll: ${r.compare.json.status}`);
  const review = r.compare.json.employees.filter((e) => e.reconciliation.status !== 'MATCHED');
  if (review.length) console.log(`  flagged by the 8-check compare (reported in its output, does not block the write): ${review.map((e) => `${e.name} ${e.reconciliation.status}`).join(', ')}`);

  if (s.calendar) {
    const days = shiftsOf(s.fx, 'A');
    const weekdays = Object.values(days).filter((d) => !d.isWeekend).length;
    console.log(`\nShift calendar, November 2026 (same for everyone in the sample): ${weekdays} weekdays`);
    for (const [date, d] of Object.entries(days)) {
      if (d.isHoliday) console.log(`  ${date} ${d.holidayName}: holidaySession ${d.holidaySession} -> counts ${d.holidaySession === 0 ? 0 : 0.5}`);
    }
    console.log(`  base days = ${weekdays} - 1 - 0.5 = ${r.updates[0].json.base_days}`);
  }

  const focus = s.focus ? new Set(s.focus.map(payrollIdOf)) : null;
  console.log(`\n${'Employee'.padEnd(12)}${fmt('base')}${fmt('working')}${fmt('LOP')}${fmt('paid')}held`);
  for (const u of r.updates) {
    const j = u.json;
    const mark = focus && focus.has(j.employee_id) ? '  <-' : '';
    console.log(`${j.name.padEnd(12)}${fmt(j.base_days)}${fmt(j.working_days)}${fmt(j.lop_days)}${fmt(j.expected_paid_days)}${j.held ? 'yes' : 'no'}${mark}`);
  }
  const written = new Set(r.updates.map((u) => u.json.name));
  const notWritten = ['A', 'B', 'C', 'D', 'E', 'F'].map((k) => `Employee ${k}`).filter((n) => !written.has(n));
  const why = {
    'Employee E': 'Office Z, not an allowed location',
    'Employee B': 'joined 16 Nov; the server-clock "joined this month" check reads November at this instant',
  };
  for (const n of notWritten) console.log(`not written: ${n} (${why[n] ?? 'see the scenario'})`);
  console.log('Payroll prorates the salary by paid / base days (subject to its own rounding). The workflow sends day counts only, never amounts.');

  console.log('\n--- update bodies sent to Zoho Payroll (MCP — Update Payrun Employee1) ---');
  for (const x of r.sent) {
    if (focus && !focus.has(x.body.employee_id)) continue;
    console.log(`${x.pass ? `retry pass ${x.pass}: ` : ''}${JSON.stringify(x.path)} ${JSON.stringify(x.body)}`);
  }

  console.log('\n--- verification (Code — Verify Payroll Paid Days) ---');
  for (const v of r.verifyPasses) {
    if (v.status === 'NEEDS_RETRY') console.log(`NEEDS_RETRY: ${v.writeMismatches.map((m) => m.name).join(', ')} -> wait ${v.wait_seconds} s (${v.wait_seconds / 60} min), retry pass ${v.retry_pass}`);
    else console.log(`${v.status}: ${v.employeesChecked} employees checked`);
  }
  if (error) console.log(`STOP: ${error.message}`);

  console.log('\n--- Cliq (Cliq — Early-Month Hold Alert) ---');
  console.log(r.cliq.posted ? `${r.cliq.reason}:\n${r.cliq.text}` : r.cliq.reason);
}

const only = process.argv[2];
if (only && !scenarios[only]) {
  console.error(`unknown scenario "${only}". Choose one of: ${Object.keys(scenarios).join(', ')}`);
  process.exit(1);
}
console.log('SAMPLE data: fictional employees and amounts. Nothing is sent to Zoho.');
for (const [key, [title, build]] of Object.entries(scenarios)) {
  if (only && only !== key) continue;
  await show(key, title, build);
}
