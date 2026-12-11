// n8n Code node: "Get Peopel Pending Leave Approvals - Retry"
// Error output of "Get Peopel Pending Leave Approvals". Restore the original input and count the attempt.
// Rate-limit errors get an escalating backoff (30s -> 2min -> 30min -> 1h). Other errors retry 3x at 30s apart.
const NODE = "Get Peopel Pending Leave Approvals";
const PARENTS = ["Schedule Trigger — Monthly (4th, 2pm)", "When clicking ‘Execute workflow’"];
const RATE_LIMIT_SCHEDULE = [30, 120, 1800, 3600]; // seconds
const NORMAL_SCHEDULE = [30, 30, 30]; // seconds
let src = null;
for (const nm of PARENTS) { try { const a = $(nm).all(); if (a && a.length) { src = a; break; } } catch (e) {} }
const out = [];
$input.all().forEach((it, idx) => {
  let j = { ...it.json };
  const errObj = j.error;
  const errStr = errObj ? JSON.stringify(errObj) : '';
  const err = (errObj && (errObj.message || (typeof errObj === 'string' ? errObj : errStr))) || 'unknown error';
  const isRateLimit = /\b429\b|rate[\s-]?limit|too many requests|quota exceeded/i.test(errStr || err);
  delete j.error;
  if (Object.keys(j).filter(k => !['__retry','__waitSeconds','__give_up'].includes(k)).length === 0 && src) j = { ...(src[idx] || src[0]).json };
  const schedule = isRateLimit ? RATE_LIMIT_SCHEDULE : NORMAL_SCHEDULE;
  const attempt = (Number(j.__retry) || 0) + 1;
  if (attempt > schedule.length) {
    out.push({ json: { __give_up: true, __error: 'Node "' + NODE + '" still failing after ' + schedule.length + ' retries' + (isRateLimit ? ' (rate-limit backoff 30s/2m/30m/1h)' : ' (30s apart)') + ': ' + err + ' | input: ' + JSON.stringify(j).slice(0, 300) }, pairedItem: { item: idx } });
    return;
  }
  j.__retry = attempt;
  j.__give_up = false;
  j.__waitSeconds = schedule[attempt - 1];
  out.push({ json: j, pairedItem: { item: idx } });
});
return out;
