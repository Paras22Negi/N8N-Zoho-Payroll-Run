// n8n Code node: "Code — Select Monthly Draft Payrun"
const input=$input.first().json;
let raw=input.structuredContent?.data;
if(!raw){const t=input.content?.[0]?.text;raw=typeof t==='string'?JSON.parse(t):t;}
if(raw?.code!==0)throw new Error(raw?.message||'Cannot list payruns');
const month=DateTime.now().minus({months:1}).toFormat('yyyy-MM');
const run=(raw.payroll_runs||[]).find(r=>r.type==='regular'&&r.status==='draft'&&String(r.pay_period_start_date||'').startsWith(month));
return [{json:{draftFound:!!run,payroll_run_id:run?.payroll_run_id||'',pay_month:month}}];
