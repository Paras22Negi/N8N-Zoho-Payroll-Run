// n8n Code node: "Extract Payrun ID1"
const input=$input.first().json;
let raw=input.structuredContent?.data;
if(!raw){const t=input.content?.[0]?.text;raw=typeof t==='string'?JSON.parse(t):t;}
const id=input.payroll_run_id||raw?.payroll_run?.payroll_run_id;
if(!id)throw new Error(raw?.message||'Missing payrun ID');
const run=raw?.payroll_run;
const month=DateTime.now().minus({months:1}).toFormat('yyyy-MM');
if(run&&(!String(run.pay_period_start_date||'').startsWith(month)||run.status!=='draft'))throw new Error('Created payrun is not the expected monthly draft');
return [{json:{payroll_run_id:String(id)}}];
