// n8n Code node: "Code — Map to Payrun Fields1"
const payrunId = $('Extract Payrun ID1').first().json.payroll_run_id;
if (!payrunId) throw new Error('Missing payrun ID');
const employees = $('Code — Compare People vs Payroll (8 Checks)1').first().json.payrunUpdateData || [];

const heldByEmployeeNumber = $('Code — Check Current-Month Hold').first().json.heldByEmployeeNumber || {};
const heldByEmail = $('Code — Check Current-Month Hold').first().json.heldByEmail || {};

function normalizeEmployeeNumber(value) {
  return String(value ?? '').trim().toUpperCase().replace(/\s+/g, '');
}
function normalizeEmail(value) {
  return String(value ?? '').trim().toLowerCase();
}

return employees.filter(e=>Number(e.expectedWorkingDays)>0).map(e=>{
  const base=Number(e.fullMonthWorkingDays), working=Number(e.eligibleWorkingDays), lop=Number(e.lopDays);
  if (e.fullMonthWorkingDays == null || ![base,working,lop].every(Number.isFinite) || base<=0 || working<0 || working>base || lop<0 || lop>working) throw new Error('Invalid payroll day counts for ' + e.name);
  return {json:{employee_id:String(e.payrollId),payroll_run_id:String(payrunId),base_days:base,working_days:working,lop_days:lop,expected_paid_days:working-lop,name:e.name,held:!!((normalizeEmployeeNumber(e.employeeNumber) && heldByEmployeeNumber[normalizeEmployeeNumber(e.employeeNumber)]) || (normalizeEmail(e.email) && heldByEmail[normalizeEmail(e.email)])),pay_month:e.payMonth,eligible_from:e.eligibleFrom,eligible_to:e.eligibleTo}};
});
