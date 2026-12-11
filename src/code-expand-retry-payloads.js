// n8n Code node: "Code — Expand Retry Payloads"
const inp = $input.first().json;
const wait = Number(inp.wait_seconds) || 120;
return (inp.writeMismatches || []).map(e => ({ json: { ...e, __waitSeconds: wait } }));
