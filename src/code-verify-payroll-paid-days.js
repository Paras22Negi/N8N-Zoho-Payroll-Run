// n8n Code node: "Code — Verify Payroll Paid Days"
// Verify saved Payroll paid days against the values sent from People.
function getAllRunItems(nodeName) {
  let all = [];
  let i = 0;
  while (true) {
    let runItems;
    try { runItems = $(nodeName).all(0, i); } catch (e) { break; }
    if (!runItems || runItems.length === 0) break;
    all = all.concat(runItems);
    i++;
  }
  return all;
}

const expected = $('Code — Map to Payrun Fields1').all().map(i => i.json);
const input = $input.first().json;
let raw = input.structuredContent?.data;
if (!raw) {
  const t = input.content?.[0]?.text;
  raw = typeof t === 'string' ? JSON.parse(t) : t;
}
if (raw?.code !== 0) throw new Error(raw?.message || 'Payroll verification failed');
if (raw.page_context?.has_more_page) throw new Error('Payroll verification is incomplete: more employee pages exist');
const actual = new Map((raw.employees || []).map(e => [String(e.employee_id), e]));

// Walk ALL accumulated runs of the update node, across the original pass and any retry pass.
// Later runs overwrite earlier ones for the same employee_id, so a retry's result always wins.
const updateRuns = getAllRunItems('MCP — Update Payrun Employee1');
const updateValues = new Map();
for (const item of updateRuns) {
  let result = item.json.structuredContent?.data;
  if (!result) { const t=item.json.content?.[0]?.text; result=typeof t==='string'?JSON.parse(t):t; }
  if (result?.code!==0) throw new Error(result?.message || 'Payroll employee update failed');
  const employee=result.data || result.employee;
  if (!employee?.employee_id) throw new Error('Payroll employee update response missing identity');
  updateValues.set(String(employee.employee_id),employee);
}

// Retry passes already done = how many times Expand Retry Payloads produced items.
const RETRY_WAITS = [120, 600, 1800]; // seconds to wait before retry pass 1, 2, 3
let passesDone = 0;
while (true) {
  let r;
  try { r = $('Code — Expand Retry Payloads').all(0, passesDone); } catch (e) { break; }
  if (!r || r.length === 0) break;
  passesDone++;
}

const writeMismatches = [];
for (const e of expected) {
  const saved=updateValues.get(String(e.employee_id));
  if (!saved || ['base_days','working_days','lop_days'].some(k=>!Number.isFinite(Number(saved[k])) || Math.abs(Number(saved[k])-Number(e[k]))>0.001)) {
    writeMismatches.push(e);
  }
}

if (writeMismatches.length) {
  if (passesDone >= RETRY_WAITS.length) {
    throw new Error('PAYROLL BASE/WORKING/LOP MISMATCH (still wrong after ' + passesDone + ' retries, waits 2m/10m/30m): ' + JSON.stringify(writeMismatches.map(e => ({employee:e.name, expected:e, returned: (() => { const s=updateValues.get(String(e.employee_id)); return s ? {base_days:s.base_days, working_days:s.working_days, lop_days:s.lop_days} : null; })() }))));
  }
  return [{json:{status:'NEEDS_RETRY', writeMismatches, retry_pass: passesDone + 1, wait_seconds: RETRY_WAITS[passesDone], payroll_run_id: $('Extract Payrun ID1').first().json.payroll_run_id}}];
}

const mismatches = [];
for (const e of expected) {
  const a = actual.get(String(e.employee_id));
  const paid = Number(e.working_days) - Number(e.lop_days);
  if (!a || !Number.isFinite(Number(a.paid_days)) || Math.abs(Number(a.paid_days) - paid) > 0.001) {
    mismatches.push({employee_id:String(e.employee_id),name:a?.employee_name || a?.full_name || '',expectedPaidDays:paid,actualPaidDays:a?.paid_days ?? null,baseDays:Number(e.base_days),workingDays:Number(e.working_days),lopDays:Number(e.lop_days)});
  }
}
if (mismatches.length) throw new Error('PAYROLL PAID DAYS MISMATCH — saved Payroll values need review; this check does not undo updates: ' + JSON.stringify(mismatches));
return [{json:{status:'VERIFIED',employeesChecked:expected.length,payroll_run_id:$('Extract Payrun ID1').first().json.payroll_run_id}}];
