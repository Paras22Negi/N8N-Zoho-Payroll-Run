// n8n Code node: "Code — Check Current-Month Hold"
function extractMcpData(itemJson) {
  if (!itemJson) return {};
  if (itemJson.structuredContent && itemJson.structuredContent.data) return itemJson.structuredContent.data;
  if (itemJson.content && Array.isArray(itemJson.content) && itemJson.content.length > 0) {
    const textData = itemJson.content[0]?.text;
    if (typeof textData === 'string') {
      try { return JSON.parse(textData); } catch (e) { return {}; }
    }
    if (textData && typeof textData === 'object') return textData;
  }
  return itemJson;
}

function findArraysByKey(obj, targetKey, found = []) {
  if (!obj || typeof obj !== 'object') return found;
  if (Object.prototype.hasOwnProperty.call(obj, targetKey) && Array.isArray(obj[targetKey])) {
    found.push(obj[targetKey]);
  }
  if (Array.isArray(obj)) {
    for (const value of obj) findArraysByKey(value, targetKey, found);
  } else {
    for (const key of Object.keys(obj)) findArraysByKey(obj[key], targetKey, found);
  }
  return found;
}

function safeString(value) {
  if (value === null || value === undefined) return '';
  return String(value);
}

function normalizeEmployeeNumber(value) {
  return safeString(value).toUpperCase().replace(/\s+/g, '');
}

function normalizeEmail(value) {
  if (!value) return '';
  return String(value).toLowerCase().trim();
}

// =====================================================================
// ELIGIBLE POPULATION — same filtered set the rest of the pipeline uses.
// Anyone not in here (wrong location, inactive, etc.) was never going to
// be paid in this run, so they must never be reported as "held" either.
// =====================================================================

const eligibleEmployees = $('Code — Build People Snapshot').first().json.employees || {};

const eligibleEmployeeNumbers = new Set();
const eligibleEmails = new Set();

for (const [snapshotEmail, person] of Object.entries(eligibleEmployees)) {
  if (!person) continue;
  const empNum = normalizeEmployeeNumber(person.employeeNumber);
  const email = normalizeEmail(person.email || snapshotEmail);
  if (empNum) eligibleEmployeeNumbers.add(empNum);
  if (email) eligibleEmails.add(email);
}

const items = $input.all();

if (!items || items.length === 0) {
  throw new Error('Current-month attendance summary returned no data — cannot safely determine payroll holds.');
}

const heldByEmployeeNumber = {};
const heldByEmail = {};
const holdList = [];

const windowStart = DateTime.now().startOf('month').toFormat('dd-MMM-yyyy');
const windowEnd = DateTime.now().toFormat('dd-MMM-yyyy');

let summaryArraysFound = 0;

for (const item of items) {
  const raw = extractMcpData(item.json);
  const summaryArrays = findArraysByKey(raw, 'summaryReport');
  summaryArraysFound += summaryArrays.length;

  for (const summaryArray of summaryArrays) {
    for (const record of summaryArray) {
      const employeeNumber = normalizeEmployeeNumber(record.employeeId || record.empid || '');
      const email = normalizeEmail(record.emailId || record.mailId || '');

      // Skip anyone outside this run's eligible population (wrong location,
      // inactive, joined this month, etc.) — they can't be held from a run
      // they were never going to be part of.
      const isEligible =
        (employeeNumber && eligibleEmployeeNumbers.has(employeeNumber)) ||
        (email && eligibleEmails.has(email));
      if (!isEligible) continue;

      const name = record.name || record.empname || '';

      const absentDays = Number(record.absentDays ?? 0);
      const unpaidLeaveDays = Number(record.LOPDays ?? record.totalUnPaidOffDays ?? 0);
      const totalHoldDays = absentDays + unpaidLeaveDays;

      if (totalHoldDays >= 0.5) {
        const entry = {
          employeeNumber,
          email,
          name,
          absentDays,
          unpaidLeaveDays,
          totalHoldDays,
          windowStart,
          windowEnd
        };

        if (employeeNumber) heldByEmployeeNumber[employeeNumber] = entry;
        if (email) heldByEmail[email] = entry;
        holdList.push(entry);
      }
    }
  }
}

if (summaryArraysFound === 0) {
  throw new Error('Current-month attendance summary had no summaryReport data — cannot safely determine payroll holds.');
}

return [{
  json: {
    windowStart,
    windowEnd,
    heldCount: holdList.length,
    heldEmployees: holdList,
    heldByEmployeeNumber,
    heldByEmail
  }
}];
