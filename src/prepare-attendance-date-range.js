// n8n Code node: "Prepare Attendance Date Range1"
const peopleData = $('Code — Build People Snapshot').first().json.employees || {};

const monthStart = DateTime.now().minus({ months: 1 }).startOf('month');
const monthEnd = DateTime.now().minus({ months: 1 }).endOf('month');

const output = [];

for (const email in peopleData) {
  const emp = peopleData[email];
  if ((emp.status || '').toLowerCase() !== 'active') continue;
  if (!emp.doj) continue;

  const dojDate = DateTime.fromFormat(emp.doj, 'yyyy-MM-dd');
  const effectiveStart = dojDate > monthStart ? dojDate : monthStart;

  output.push({
    json: {
      email: emp.email,
      name: emp.name,
      erecno: emp.zohoPeopleId,
      fromDate: effectiveStart.toFormat('dd-MMM-yyyy'),
      toDate: monthEnd.toFormat('dd-MMM-yyyy')
    }
  });
}

return output;
