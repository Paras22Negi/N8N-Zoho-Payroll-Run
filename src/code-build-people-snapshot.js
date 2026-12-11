// n8n Code node: "Code — Build People Snapshot"
// =====================================================================
// CODE — BUILD PEOPLE SNAPSHOT
// VERSION: 3.0
//
// SOURCES:
// 1. Location and Status Filter for Employee
// 2. MCP — Get Attendance Summary1
// 3. MCP — Get Holiday List1
// 4. MCP — Get Employee Shift Details1
//
// PURPOSE:
// Build one consolidated employee snapshot containing:
// - Employee master information
// - Attendance summary
// - Calendar days
// - Weekends
// - Holidays
// - Expected payable days
// - Paid leave
// - Unpaid leave / LOP
// - Total leave
// - Absenteeism
// - Complete shift calendar
//
// Employee photograph intentionally excluded.
// =====================================================================


const filteredItems = $('Location and Status Filter for Employee').all();
const attendanceItems = $('MCP — Get Attendance Summary1').all();
const holidayItems = $('MCP — Get Holiday List1').all();
const shiftItems = $('MCP — Get Employee Shift Details1').all();

function safeString(value) {
  if (value === null || value === undefined) return '';
  return String(value);
}

function normalizeEmail(value) {
  if (!value) return '';
  return String(value).toLowerCase().trim();
}

function convertDateFormats(dateStr) {
  if (!dateStr) return '';
  dateStr = String(dateStr).trim();
  if (dateStr.includes('-') && dateStr.split('-')[0].length === 4) return dateStr;
  const months = { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06', Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' };
  const parts = dateStr.split('-');
  if (parts.length === 3) {
    const day = parts[0].padStart(2, '0');
    const month = months[parts[1]] || '01';
    const year = parts[2];
    return `${year}-${month}-${day}`;
  }
  return dateStr;
}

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
  if (Object.prototype.hasOwnProperty.call(obj, targetKey) && Array.isArray(obj[targetKey])) found.push(obj[targetKey]);
  if (Array.isArray(obj)) {
    for (const value of obj) findArraysByKey(value, targetKey, found);
  } else {
    for (const key of Object.keys(obj)) findArraysByKey(obj[key], targetKey, found);
  }
  return found;
}

const attendanceByEmployeeNumber = {};
const attendanceByEmail = {};
for (const item of attendanceItems) {
  const raw = extractMcpData(item.json);
  const summaryArrays = findArraysByKey(raw, 'summaryReport');
  for (const summaryArray of summaryArrays) {
    for (const record of summaryArray) {
      const employeeNumber = safeString(record.employeeId || record.empid || '').trim();
      const email = normalizeEmail(record.emailId || record.mailId || '');
      if (employeeNumber) attendanceByEmployeeNumber[employeeNumber] = record;
      if (email) attendanceByEmail[email] = record;
    }
  }
}

const shiftByEmployeeNumber = {};
const shiftByEmail = {};
for (const item of shiftItems) {
  const raw = extractMcpData(item.json);
  const dataArrays = findArraysByKey(raw, 'data');
  for (const dataArray of dataArrays) {
    for (const record of dataArray) {
      if (!record || typeof record !== 'object' || !record.shiftList) continue;
      const employeeNumber = safeString(record.empid || record.employeeId || '').trim();
      const email = normalizeEmail(record.emailId || record.mailId || '');
      if (employeeNumber) shiftByEmployeeNumber[employeeNumber] = record;
      if (email) shiftByEmail[email] = record;
    }
  }
}

const allHolidays = [];
for (const item of holidayItems) {
  const raw = extractMcpData(item.json);
  const holidayArrays = findArraysByKey(raw, 'holidays');
  for (const holidayArray of holidayArrays) {
    for (const holiday of holidayArray) {
      const serialized = JSON.stringify(holiday);
      const alreadyExists = allHolidays.some(existing => JSON.stringify(existing) === serialized);
      if (!alreadyExists) allHolidays.push(holiday);
    }
  }
}

const peopleSnapshot = {};
let attendanceMatched = 0;
let attendanceMissing = 0;
let shiftMatched = 0;
let shiftMissing = 0;

for (const item of filteredItems) {
  const empInfo = item.json || {};
  const email = normalizeEmail(empInfo.EmailID || empInfo.emailId || empInfo.Email || '');
  if (!email) continue;

  const employeeNumber = safeString(empInfo.EmployeeID || empInfo.EmployeeId || empInfo.Employee_Number || empInfo.empid || '').trim();
  const attendance = attendanceByEmployeeNumber[employeeNumber] || attendanceByEmail[email] || null;
  if (attendance) attendanceMatched++; else attendanceMissing++;
  const shift = shiftByEmployeeNumber[employeeNumber] || shiftByEmail[email] || null;
  if (shift) shiftMatched++; else shiftMissing++;

  let name = '';
  if (empInfo.FirstName && empInfo.LastName) name = `${empInfo.FirstName} ${empInfo.LastName}`.trim();
  else if (empInfo.FirstName) name = String(empInfo.FirstName).trim();
  else if (shift?.empname) name = shift.empname;
  else if (attendance?.name) name = attendance.name;
  else name = email.split('@')[0];

  const status = empInfo.Employeestatus || empInfo.EmployeeStatus || 'Active';
  const dojRaw = empInfo.Dateofjoining || empInfo.DateOfJoining || '';
  const exitRaw = empInfo.Dateofexit || empInfo.DateOfExit || '';
  const zohoPeopleId = safeString(empInfo.Zoho_ID || empInfo.ZohoID || '');
  const employeeRecordNumber = safeString(shift?.erecno || attendance?.erecno || empInfo.erecno || '');
  const locationId = safeString(shift?.locationId || attendance?.locationId || empInfo.LocationID || empInfo.Location_Id || '');
  const locationName = empInfo.LocationName || empInfo.Location || '';

  const calendarDays = Number(attendance?.totalDays ?? 0);
  const weekendDays = Number(attendance?.totalWeekendCount ?? attendance?.weekendDays ?? attendance?.zp_weekendCount ?? 0);
  const holidayDays = Number(attendance?.holidayDays ?? attendance?.zp_HolidayCount ?? 0);
  const expectedWorkingDays = Number(attendance?.expectedWorkingDays ?? 0);
  const expectedPayableDays = Number(attendance?.expectedPayableDays ?? 0);
  const totalPayableDays = Number(attendance?.totalPayableDays ?? 0);
  const paidLeaveDays = Number(attendance?.paidLeaveDays ?? 0);
  const unpaidLeaveDays = Number(attendance?.LOPDays ?? attendance?.totalUnPaidOffDays ?? 0);
  const absentDays = Number(attendance?.absentDays ?? 0);
  const totalLeaveDays = paidLeaveDays + unpaidLeaveDays;
  const presentDays = Number(attendance?.presentDays ?? 0);
  const totalWorkedDays = Number(attendance?.totalWorkedDays ?? 0);
  const onDutyDays = Number(attendance?.onDutyDays ?? 0);
  const totalHours = attendance?.totalHours || '';
  const paidLeaveHours = attendance?.paidLeaveHours || '00:00';
  const lopHours = attendance?.LOPHours || '00:00';
  const onDutyHours = attendance?.onDutyHours || '00:00';
  const shiftList = (shift && shift.shiftList && typeof shift.shiftList === 'object') ? shift.shiftList : {};

  peopleSnapshot[email] = {
    zohoPeopleId, employeeNumber, employeeRecordNumber, name, email,
    status,
    department: empInfo.Department || attendance?.deptName || '',
    designation: empInfo.Designation || '',
    doj: convertDateFormats(dojRaw),
    exitDate: convertDateFormats(exitRaw),
    locationId, locationName,
    accountNumber: empInfo.Account_Number || '',
    bankName: empInfo.Bank_Name1 || '',
    ifsc: empInfo.IFSC_Code || '',
    payrollCalendar: { calendarDays, weekendDays, holidayDays, expectedWorkingDays, expectedPayableDays, totalPayableDays },
    leaveSummary: { totalLeaveDays, paidLeaveDays, unpaidLeaveDays, paidLeaveHours, unpaidLeaveHours: lopHours },
    attendanceSummary: { presentDays, totalWorkedDays, onDutyDays, absentDays, totalHours, onDutyHours },
    shiftList
  };
}

const payrollMonth = DateTime.now().setZone('Asia/Kolkata').minus({months:1});
const monthStartISO = payrollMonth.startOf('month').toFormat('yyyy-MM-dd');
const monthEndISO = payrollMonth.endOf('month').toFormat('yyyy-MM-dd');
const monthDays = Number(monthEndISO.slice(-2));
const monthPrefix = monthStartISO.slice(0,8);
for (const emp of Object.values(peopleSnapshot)) {
  const cal = emp.payrollCalendar;
  const eligibleFrom = emp.doj && emp.doj > monthStartISO ? emp.doj : monthStartISO;
  const eligibleTo = emp.exitDate && emp.exitDate < monthEndISO ? emp.exitDate : monthEndISO;
  let full = 0, eligible = 0;
  const missing = [];
  for (let day=1; day<=monthDays; day++) {
    const date = monthPrefix + String(day).padStart(2,'0');
    const shiftDay = emp.shiftList[date];
    if (!shiftDay) { missing.push(date); continue; }
    let units = 1;
    if (shiftDay.isHoliday === true) {
      const holidaySession = Number(shiftDay.holidaySession ?? 0);
      if (![0,1,2].includes(holidaySession)) throw new Error('Unknown holiday session: ' + emp.name + ' ' + date);
      units = holidaySession === 0 ? 0 : 0.5;
    } else if (shiftDay.isWeekend === true) {
      const session = Number(shiftDay.weekendSession);
      if (![0,1,2].includes(session)) throw new Error('Unknown weekend session: ' + emp.name + ' ' + date);
      units = session === 0 ? 0 : 0.5;
    }
    full += units;
    if (date >= eligibleFrom && date <= eligibleTo) eligible += units;
  }
  if (Number(cal.expectedWorkingDays) > 0) {
    if (missing.length) throw new Error('Incomplete full-month shift calendar: ' + emp.name + ' missing ' + missing.join(','));
    if (Math.abs(eligible - Number(cal.expectedWorkingDays)) > 0.001) throw new Error('Eligible shift days disagree with People attendance: ' + emp.name + ', calendar=' + eligible + ', People=' + cal.expectedWorkingDays);
  }
  cal.payMonth = monthStartISO.slice(0,7);
  cal.fullMonthWorkingDays = missing.length ? null : full;
  cal.eligibleWorkingDays = Number(cal.expectedWorkingDays);
  cal.eligibleFrom = eligibleFrom;
  cal.eligibleTo = eligibleTo;
  cal.calendarEligibleWorkingDays = missing.length ? null : eligible;
  cal.fullMonthCalendarComplete = missing.length === 0;
}

return [{
  json: {
    version: '3.0',
    snapshotCreatedAt: new Date().toISOString(),
    totalEmployees: Object.keys(peopleSnapshot).length,
    diagnostics: { filteredEmployees: filteredItems.length, attendanceRecordsFound: Object.keys(attendanceByEmployeeNumber).length, attendanceMatched, attendanceMissing, shiftRecordsFound: Object.keys(shiftByEmployeeNumber).length, shiftMatched, shiftMissing, holidayRecordsFound: allHolidays.length },
    holidays: allHolidays,
    employees: peopleSnapshot
  }
}];
