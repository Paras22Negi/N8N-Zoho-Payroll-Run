// n8n Code node: "Code — Compare People vs Payroll (8 Checks)1"
// =====================================================================
// NODE 25: COMPARE PEOPLE VS PAYROLL
// VERSION: 4.1
// =====================================================================
//
// TABLE 1 = ZOHO PEOPLE SNAPSHOT
// TABLE 2 = ZOHO PAYROLL SNAPSHOT
//
// PURPOSE:
// Create ONE consolidated employee-wise output containing:
//
// A. 8 COMMON DATA POINTS
//    1. Employee Number
//    2. Name
//    3. Email
//    4. Status
//    5. Department
//    6. Designation
//    7. Date of Joining
//    8. Bank Account Number
//
// B. TABLE 1 UNIQUE DATA — ZOHO PEOPLE
//    - Zoho People ID
//    - Employee Record Number
//    - Exit Date
//    - Location ID
//    - Location Name
//    - Bank Name
//    - IFSC
//    - Payroll Calendar
//    - Leave Summary
//    - Attendance Summary
//    - Shift List
//
// C. TABLE 2 UNIQUE DATA — ZOHO PAYROLL
//    - Payroll ID
//    - CTC
//    - Monthly Gross
//    - Monthly Salary
//    - PF Eligibility
//    - UAN
//    - ESI Eligibility
//    - ESI Number
//    - Payment Mode
//
// EMPLOYEE MATCHING:
// Primary   = Employee Number
// Fallback  = Email
//
// IMPORTANT:
// Absence / leave is NOT treated as a reconciliation mismatch here.
// Those values are preserved as Table 1 operational data.
//
// =====================================================================


// =====================================================================
// STEP 1 — LOAD TABLE 1 AND TABLE 2
// =====================================================================

let peopleData = {};
let payrollData = {};

try {

  peopleData =
    $('Code — Build People Snapshot')
      .first()
      .json
      .employees || {};

} catch (e) {

  console.log(
    'WARNING: Could not find Code — Build People Snapshot'
  );

}


try {

  payrollData =
    $('Code — Build Payroll Snapshot Object1')
      .first()
      .json
      .employees || {};

} catch (e) {

  console.log(
    'WARNING: Could not find Code — Build Payroll Snapshot Object1'
  );

}


// =====================================================================
// STEP 2 — HELPER FUNCTIONS
// =====================================================================

function safeString(value) {

  if (
    value === null ||
    value === undefined
  ) {
    return '';
  }

  return String(value).trim();
}


// ---------------------------------------------------------------------
// EMAIL
// ---------------------------------------------------------------------

function normalizeEmail(value) {

  return safeString(value)
    .toLowerCase()
    .trim();

}


// ---------------------------------------------------------------------
// EMPLOYEE NUMBER
// ---------------------------------------------------------------------

function normalizeEmployeeNumber(value) {

  return safeString(value)
    .toUpperCase()
    .replace(/\s+/g, '');

}


// ---------------------------------------------------------------------
// GENERAL TEXT
// ---------------------------------------------------------------------

function normalizeText(value) {

  return safeString(value)
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

}


// ---------------------------------------------------------------------
// BANK ACCOUNT
//
// Ignore:
// - spaces
// - hyphens
//
// Keep as STRING.
// Never convert bank account numbers to Number.
// ---------------------------------------------------------------------

function normalizeBankAccount(value) {

  return safeString(value)
    .replace(/[\s-]/g, '')
    .toUpperCase();

}


// ---------------------------------------------------------------------
// DATE NORMALIZATION
//
// Supports:
//
// YYYY-MM-DD
// DD-MMM-YYYY
//
// Example:
// 03-Sep-2026 → 2026-09-03
// ---------------------------------------------------------------------

function normalizeDate(value) {

  const raw =
    safeString(value);

  if (!raw) {
    return '';
  }


  // Already YYYY-MM-DD

  if (
    /^\d{4}-\d{2}-\d{2}$/.test(raw)
  ) {

    return raw;

  }


  const months = {

    jan: '01',
    feb: '02',
    mar: '03',
    apr: '04',
    may: '05',
    jun: '06',
    jul: '07',
    aug: '08',
    sep: '09',
    oct: '10',
    nov: '11',
    dec: '12'

  };


  const parts =
    raw.split('-');


  if (parts.length === 3) {

    const day =
      safeString(parts[0])
        .padStart(2, '0');

    const month =
      months[
        safeString(parts[1])
          .toLowerCase()
      ];

    const year =
      safeString(parts[2]);


    if (
      month &&
      /^\d{4}$/.test(year)
    ) {

      return `${year}-${month}-${day}`;

    }

  }


  // If unknown format,
  // return normalized text instead of guessing.

  return normalizeText(raw);

}


// =====================================================================
// STEP 3 — COMMON FIELD COMPARISON
// =====================================================================

function compareValues(
  peopleValue,
  payrollValue,
  type = 'text'
) {

  let peopleNormalized = '';
  let payrollNormalized = '';


  switch (type) {

    case 'email':

      peopleNormalized =
        normalizeEmail(peopleValue);

      payrollNormalized =
        normalizeEmail(payrollValue);

      break;


    case 'employeeNumber':

      peopleNormalized =
        normalizeEmployeeNumber(
          peopleValue
        );

      payrollNormalized =
        normalizeEmployeeNumber(
          payrollValue
        );

      break;


    case 'bank':

      peopleNormalized =
        normalizeBankAccount(
          peopleValue
        );

      payrollNormalized =
        normalizeBankAccount(
          payrollValue
        );

      break;


    case 'date':

      peopleNormalized =
        normalizeDate(
          peopleValue
        );

      payrollNormalized =
        normalizeDate(
          payrollValue
        );

      break;


    default:

      peopleNormalized =
        normalizeText(
          peopleValue
        );

      payrollNormalized =
        normalizeText(
          payrollValue
        );

  }


  const peoplePresent =
    peopleNormalized !== '';

  const payrollPresent =
    payrollNormalized !== '';


  let status = '';


  // -----------------------------------------------------------------
  // BOTH BLANK
  // -----------------------------------------------------------------

  if (
    !peoplePresent &&
    !payrollPresent
  ) {

    status =
      'BOTH_BLANK';

  }


  // -----------------------------------------------------------------
  // MISSING IN PEOPLE
  // -----------------------------------------------------------------

  else if (!peoplePresent) {

    status =
      'MISSING_IN_PEOPLE';

  }


  // -----------------------------------------------------------------
  // MISSING IN PAYROLL
  // -----------------------------------------------------------------

  else if (!payrollPresent) {

    status =
      'MISSING_IN_PAYROLL';

  }


  // -----------------------------------------------------------------
  // MATCH
  // -----------------------------------------------------------------

  else if (
    peopleNormalized ===
    payrollNormalized
  ) {

    status =
      'MATCH';

  }


  // -----------------------------------------------------------------
  // MISMATCH
  // -----------------------------------------------------------------

  else {

    status =
      'MISMATCH';

  }


  return {

    people:
      peopleValue ?? '',

    payroll:
      payrollValue ?? '',

    match:
      (
        status === 'MATCH' ||
        status === 'BOTH_BLANK'
      ),

    status:
      status

  };

}


// =====================================================================
// STEP 4 — BUILD PEOPLE INDEX
// =====================================================================

const peopleByEmployeeNumber = {};
const peopleByEmail = {};


for (
  const [snapshotEmail, person]
  of Object.entries(peopleData)
) {

  if (!person) {
    continue;
  }


  const employeeNumber =
    normalizeEmployeeNumber(
      person.employeeNumber
    );


  const email =
    normalizeEmail(
      person.email ||
      snapshotEmail
    );


  if (employeeNumber) {

    peopleByEmployeeNumber[
      employeeNumber
    ] = person;

  }


  if (email) {

    peopleByEmail[
      email
    ] = person;

  }

}


// =====================================================================
// STEP 5 — BUILD PAYROLL INDEX
// =====================================================================

const payrollByEmployeeNumber = {};
const payrollByEmail = {};


for (
  const [snapshotEmail, pay]
  of Object.entries(payrollData)
) {

  if (!pay) {
    continue;
  }


  const employeeNumber =
    normalizeEmployeeNumber(
      pay.employeeNumber
    );


  const email =
    normalizeEmail(
      pay.email ||
      snapshotEmail
    );


  if (employeeNumber) {

    payrollByEmployeeNumber[
      employeeNumber
    ] = pay;

  }


  if (email) {

    payrollByEmail[
      email
    ] = pay;

  }

}


// =====================================================================
// STEP 6 — BUILD MASTER EMPLOYEE LIST
//
// Employee Number is the canonical key wherever available.
// Email is used only when Employee Number is unavailable.
// =====================================================================

const masterEmployees = new Map();


// ---------------------------------------------------------------------
// ADD PEOPLE EMPLOYEES
// ---------------------------------------------------------------------

for (
  const [snapshotEmail, person]
  of Object.entries(peopleData)
) {

  if (!person) {
    continue;
  }


  const employeeNumber =
    normalizeEmployeeNumber(
      person.employeeNumber
    );


  const email =
    normalizeEmail(
      person.email ||
      snapshotEmail
    );


  const key =
    employeeNumber
      ? `EMP:${employeeNumber}`
      : `EMAIL:${email}`;


  if (
    key !== 'EMAIL:'
  ) {

    masterEmployees.set(
      key,
      true
    );

  }

}


// ---------------------------------------------------------------------
// ADD PAYROLL EMPLOYEES
// ---------------------------------------------------------------------

for (
  const [snapshotEmail, pay]
  of Object.entries(payrollData)
) {

  if (!pay) {
    continue;
  }


  const employeeNumber =
    normalizeEmployeeNumber(
      pay.employeeNumber
    );


  const email =
    normalizeEmail(
      pay.email ||
      snapshotEmail
    );


  let key = '';


  // ---------------------------------------------------------------
  // PRIMARY KEY = EMPLOYEE NUMBER
  // ---------------------------------------------------------------

  if (employeeNumber) {

    key =
      `EMP:${employeeNumber}`;

  }


  // ---------------------------------------------------------------
  // NO EMPLOYEE NUMBER → EMAIL
  // ---------------------------------------------------------------

  else if (email) {

    // If email belongs to a People employee
    // who DOES have an employee number,
    // use that employee number key.

    const matchingPerson =
      peopleByEmail[email];


    const peopleEmployeeNumber =
      normalizeEmployeeNumber(
        matchingPerson?.employeeNumber
      );


    if (peopleEmployeeNumber) {

      key =
        `EMP:${peopleEmployeeNumber}`;

    }

    else {

      key =
        `EMAIL:${email}`;

    }

  }


  if (key) {

    masterEmployees.set(
      key,
      true
    );

  }

}


// =====================================================================
// STEP 7 — DIAGNOSTICS
// =====================================================================

const diagnostics = {

  table1PeopleEmployees:
    Object.keys(peopleData).length,

  table2PayrollEmployees:
    Object.keys(payrollData).length,

  totalEmployeesReconciled:
    0,

  employeesPresentInBoth:
    0,

  peopleOnlyActive:
    0,

  peopleOnlyInactive:
    0,

  payrollOnly:
    0,

  matchedByEmployeeNumber:
    0,

  matchedByEmailFallback:
    0,

  employeesFullyMatched:
    0,

  employeesRequiringReview:
    0,

  totalCommonFieldsChecked:
    0,

  totalCommonFieldMatches:
    0,

  totalCommonFieldMismatches:
    0,

  totalCommonFieldsMissing:
    0

};


// =====================================================================
// STEP 8 — RECONCILE EMPLOYEES
// =====================================================================

const employees = [];


for (
  const masterKey
  of masterEmployees.keys()
) {

  let person = null;
  let pay = null;

  let matchMethod =
    'NONE';


  // =================================================================
  // EMPLOYEE NUMBER MASTER KEY
  // =================================================================

  if (
    masterKey.startsWith('EMP:')
  ) {

    const employeeNumber =
      masterKey.substring(4);


    person =
      peopleByEmployeeNumber[
        employeeNumber
      ] || null;


    pay =
      payrollByEmployeeNumber[
        employeeNumber
      ] || null;


    // ---------------------------------------------------------------
    // MATCHED DIRECTLY BY EMPLOYEE NUMBER
    // ---------------------------------------------------------------

    if (
      person &&
      pay
    ) {

      matchMethod =
        'EMPLOYEE_NUMBER';

      diagnostics
        .matchedByEmployeeNumber++;

    }


    // ---------------------------------------------------------------
    // PAYROLL MISSING BY EMPLOYEE NUMBER
    // TRY PEOPLE EMAIL
    // ---------------------------------------------------------------

    else if (
      person &&
      !pay
    ) {

      const email =
        normalizeEmail(
          person.email
        );


      if (
        email &&
        payrollByEmail[email]
      ) {

        pay =
          payrollByEmail[email];

        matchMethod =
          'EMAIL_FALLBACK';

        diagnostics
          .matchedByEmailFallback++;

      }

    }


    // ---------------------------------------------------------------
    // PEOPLE MISSING BY EMPLOYEE NUMBER
    // TRY PAYROLL EMAIL
    // ---------------------------------------------------------------

    else if (
      !person &&
      pay
    ) {

      const email =
        normalizeEmail(
          pay.email
        );


      if (
        email &&
        peopleByEmail[email]
      ) {

        person =
          peopleByEmail[email];

        matchMethod =
          'EMAIL_FALLBACK';

        diagnostics
          .matchedByEmailFallback++;

      }

    }

  }


  // =================================================================
  // EMAIL MASTER KEY
  // =================================================================

  else if (
    masterKey.startsWith('EMAIL:')
  ) {

    const email =
      masterKey.substring(6);


    person =
      peopleByEmail[email] ||
      null;


    pay =
      payrollByEmail[email] ||
      null;


    if (
      person &&
      pay
    ) {

      matchMethod =
        'EMAIL_FALLBACK';

      diagnostics
        .matchedByEmailFallback++;

    }

  }


  // =================================================================
  // CANONICAL EMPLOYEE IDENTITY
  // =================================================================

  const employeeNumber =
    safeString(
      person?.employeeNumber ||
      pay?.employeeNumber ||
      ''
    );


  const name =
    safeString(
      person?.name ||
      pay?.name ||
      ''
    );


  const email =
    normalizeEmail(
      person?.email ||
      pay?.email ||
      ''
    );


  // =================================================================
  // SOURCE PRESENCE STATUS
  // =================================================================

  let sourceStatus = '';


  if (
    person &&
    pay
  ) {

    sourceStatus =
      'PRESENT_IN_BOTH';

    diagnostics
      .employeesPresentInBoth++;

  }


  else if (
    person &&
    !pay
  ) {

    const peopleStatus =
      normalizeText(
        person.status
      );


    if (
      peopleStatus === 'resigned' ||
      peopleStatus === 'terminated' ||
      peopleStatus === 'inactive'
    ) {

      sourceStatus =
        'PEOPLE_ONLY_INACTIVE';

      diagnostics
        .peopleOnlyInactive++;

    }

    else {

      sourceStatus =
        'PEOPLE_ONLY_ACTIVE';

      diagnostics
        .peopleOnlyActive++;

    }

  }


  else if (
    !person &&
    pay
  ) {

    sourceStatus =
      'PAYROLL_ONLY';

    diagnostics
      .payrollOnly++;

  }


  // =================================================================
  // TABLE 1 ↔ TABLE 2
  // 8 COMMON DATA POINTS
  // =================================================================

  const commonData = {


    // ---------------------------------------------------------------
    // 1. EMPLOYEE NUMBER
    // ---------------------------------------------------------------

    employeeNumber:
      compareValues(
        person?.employeeNumber,
        pay?.employeeNumber,
        'employeeNumber'
      ),


    // ---------------------------------------------------------------
    // 2. NAME
    // ---------------------------------------------------------------

    name:
      compareValues(
        person?.name,
        pay?.name,
        'text'
      ),


    // ---------------------------------------------------------------
    // 3. EMAIL
    // ---------------------------------------------------------------

    email:
      compareValues(
        person?.email,
        pay?.email,
        'email'
      ),


    // ---------------------------------------------------------------
    // 4. STATUS
    // ---------------------------------------------------------------

    status:
      compareValues(
        person?.status,
        pay?.status,
        'text'
      ),


    // ---------------------------------------------------------------
    // 5. DEPARTMENT
    // ---------------------------------------------------------------

    department:
      compareValues(
        person?.department,
        pay?.department,
        'text'
      ),


    // ---------------------------------------------------------------
    // 6. DESIGNATION
    // ---------------------------------------------------------------

    designation:
      compareValues(
        person?.designation,
        pay?.designation,
        'text'
      ),


    // ---------------------------------------------------------------
    // 7. DATE OF JOINING
    // ---------------------------------------------------------------

    doj:
      compareValues(
        person?.doj,
        pay?.doj,
        'date'
      ),


    // ---------------------------------------------------------------
    // 8. BANK ACCOUNT NUMBER
    // ---------------------------------------------------------------

    bankAccountNumber:
      compareValues(
        person?.accountNumber,
        pay?.bankAccountNumber,
        'bank'
      )

  };


  // =================================================================
  // COMMON DATA SUMMARY
  // =================================================================

  let matchedFields = 0;
  let mismatchedFields = 0;
  let missingFields = 0;
  let bothBlankFields = 0;


  for (
    const result
    of Object.values(commonData)
  ) {

    diagnostics
      .totalCommonFieldsChecked++;


    if (
      result.status === 'MATCH'
    ) {

      matchedFields++;

      diagnostics
        .totalCommonFieldMatches++;

    }


    else if (
      result.status === 'BOTH_BLANK'
    ) {

      bothBlankFields++;

    }


    else if (
      result.status === 'MISMATCH'
    ) {

      mismatchedFields++;

      diagnostics
        .totalCommonFieldMismatches++;

    }


    else if (
      result.status === 'MISSING_IN_PEOPLE' ||
      result.status === 'MISSING_IN_PAYROLL'
    ) {

      missingFields++;

      diagnostics
        .totalCommonFieldsMissing++;

    }

  }


  // =================================================================
  // TABLE 1 UNIQUE DATA
  // ZOHO PEOPLE
  // =================================================================

  const table1PeopleUnique = {

    zohoPeopleId:
      safeString(
        person?.zohoPeopleId
      ),

    employeeRecordNumber:
      safeString(
        person?.employeeRecordNumber
      ),

    exitDate:
      person?.exitDate || '',

    locationId:
      safeString(
        person?.locationId
      ),

    locationName:
      person?.locationName || '',

    bankName:
      person?.bankName || '',

    ifsc:
      person?.ifsc || '',


    // ---------------------------------------------------------------
    // PAYROLL CALENDAR FROM PEOPLE
    // ---------------------------------------------------------------

    payrollCalendar:
      person?.payrollCalendar || {},


    // ---------------------------------------------------------------
    // LEAVE SUMMARY FROM PEOPLE
    // ---------------------------------------------------------------

    leaveSummary:
      person?.leaveSummary || {},


    // ---------------------------------------------------------------
    // ATTENDANCE SUMMARY FROM PEOPLE
    // ---------------------------------------------------------------

    attendanceSummary:
      person?.attendanceSummary || {},


    // ---------------------------------------------------------------
    // COMPLETE SHIFT CALENDAR
    // ---------------------------------------------------------------

    shiftList:
      person?.shiftList || {}

  };


  // =================================================================
  // TABLE 2 UNIQUE DATA
  // ZOHO PAYROLL
  // =================================================================

  const table2PayrollUnique = {

    payrollId:
      safeString(
        pay?.payrollId
      ),

    ctc:
      pay?.ctc ?? 0,

    monthlyGross:
      pay?.monthlyGross ?? 0,

    monthlySalary:
      pay?.monthlySalary ?? 0,

    isPfEligible:
      pay?.isPfEligible ?? false,

    uan:
      safeString(
        pay?.uan
      ),

    isEsiEligible:
      pay?.isEsiEligible ?? false,

    esiNumber:
      safeString(
        pay?.esiNumber
      ),

    paymentMode:
      pay?.paymentMode || ''

  };


  // =================================================================
  // DETERMINE FINAL RECONCILIATION STATUS
  // =================================================================

  let reconciliationStatus = '';


  // -----------------------------------------------------------------
  // PRESENT IN BOTH
  // -----------------------------------------------------------------

  if (
    sourceStatus ===
    'PRESENT_IN_BOTH'
  ) {

    if (
      mismatchedFields === 0 &&
      missingFields === 0
    ) {

      reconciliationStatus =
        'MATCHED';

      diagnostics
        .employeesFullyMatched++;

    }

    else {

      reconciliationStatus =
        'REVIEW_REQUIRED';

      diagnostics
        .employeesRequiringReview++;

    }

  }


  // -----------------------------------------------------------------
  // INACTIVE PEOPLE EMPLOYEE
  // MISSING FROM PAYROLL IS ACCEPTABLE
  // -----------------------------------------------------------------

  else if (
    sourceStatus ===
    'PEOPLE_ONLY_INACTIVE'
  ) {

    reconciliationStatus =
      'EXPECTED_INACTIVE';

  }


  // -----------------------------------------------------------------
  // ACTIVE PEOPLE EMPLOYEE MISSING PAYROLL
  // -----------------------------------------------------------------

  else if (
    sourceStatus ===
    'PEOPLE_ONLY_ACTIVE'
  ) {

    reconciliationStatus =
      'MISSING_FROM_PAYROLL';

    diagnostics
      .employeesRequiringReview++;

  }


  // -----------------------------------------------------------------
  // PAYROLL EMPLOYEE MISSING PEOPLE
  // -----------------------------------------------------------------

  else if (
    sourceStatus ===
    'PAYROLL_ONLY'
  ) {

    reconciliationStatus =
      'MISSING_FROM_PEOPLE';

    diagnostics
      .employeesRequiringReview++;

  }


  // =================================================================
  // BUILD EMPLOYEE OUTPUT
  // =================================================================

  employees.push({

    // ---------------------------------------------------------------
    // EMPLOYEE IDENTITY
    // ---------------------------------------------------------------

    employeeNumber:
      employeeNumber,

    name:
      name,

    email:
      email,


    // ---------------------------------------------------------------
    // RECONCILIATION RESULT
    // ---------------------------------------------------------------

    reconciliation: {

      status:
        reconciliationStatus,

      sourceStatus:
        sourceStatus,

      matchMethod:
        matchMethod,

      commonFields:
        8,

      matchedFields:
        matchedFields,

      mismatchedFields:
        mismatchedFields,

      missingFields:
        missingFields,

      bothBlankFields:
        bothBlankFields

    },


    // ===============================================================
    // COMMON DATA
    // TABLE 1 PEOPLE ↔ TABLE 2 PAYROLL
    // ===============================================================

    commonData:
      commonData,


    // ===============================================================
    // TABLE 1 UNIQUE DATA
    // ===============================================================

    table1PeopleUnique:
      table1PeopleUnique,


    // ===============================================================
    // TABLE 2 UNIQUE DATA
    // ===============================================================

    table2PayrollUnique:
      table2PayrollUnique

  });


  diagnostics
    .totalEmployeesReconciled++;

}


// =====================================================================
// STEP 8.5 — BUILD PAYRUN UPDATE DATA
//
// SEPARATE, TOP-LEVEL ARRAY containing ONLY the fields needed to
// update the payrun: calendar days, weekends, holidays, expected
// payable days, paid/unpaid leave, LOP/absent days.
//
// This is built from the already-reconciled `employees` array above,
// so it only includes employees who exist in BOTH People and Payroll
// (i.e. have a valid payrollId) — since only those can actually be
// updated in Zoho Payroll.
// =====================================================================

const payrunUpdateData = [];

for (const emp of employees) {

  // Skip employees with no Payroll ID — nothing to update in Payroll
  if (!emp.table2PayrollUnique?.payrollId) {
    continue;
  }

  const cal = emp.table1PeopleUnique?.payrollCalendar || {};
  const leave = emp.table1PeopleUnique?.leaveSummary || {};
  const att = emp.table1PeopleUnique?.attendanceSummary || {};

  payrunUpdateData.push({

    employeeNumber: emp.employeeNumber,
    name: emp.name,
    email: emp.email,
    payrollId: emp.table2PayrollUnique.payrollId,

    calendarDays: cal.calendarDays ?? 0,
    weekendDays: cal.weekendDays ?? 0,
    holidayDays: cal.holidayDays ?? 0,
    expectedWorkingDays: cal.expectedWorkingDays ?? 0,
    fullMonthWorkingDays: cal.fullMonthWorkingDays,
    eligibleWorkingDays: cal.eligibleWorkingDays,
    payMonth: cal.payMonth,
    eligibleFrom: cal.eligibleFrom,
    eligibleTo: cal.eligibleTo,
    expectedPayableDays: cal.expectedPayableDays ?? 0,
    totalPayableDays: Number(cal.expectedWorkingDays ?? 0) - (Number(att.absentDays ?? 0) + Number(leave.unpaidLeaveDays ?? 0)),

    paidLeaveDays: leave.paidLeaveDays ?? 0,
    unpaidLeaveDays: leave.unpaidLeaveDays ?? 0,
    totalLeaveDays: leave.totalLeaveDays ?? 0,

    absentDays: att.absentDays ?? 0,
    lopDays: Number(att.absentDays ?? 0) + Number(leave.unpaidLeaveDays ?? 0)   // LOP = absence plus unpaid leave

  });

}


// =====================================================================
// STEP 9 — SORT EMPLOYEES
//
// Sort by Employee Number.
// If Employee Number is blank, sort by email.
// =====================================================================

employees.sort(
  (a, b) => {

    const aKey =
      normalizeEmployeeNumber(
        a.employeeNumber
      ) ||
      normalizeEmail(
        a.email
      );


    const bKey =
      normalizeEmployeeNumber(
        b.employeeNumber
      ) ||
      normalizeEmail(
        b.email
      );


    return aKey.localeCompare(
      bKey,
      undefined,
      {
        numeric: true,
        sensitivity: 'base'
      }
    );

  }
);


// =====================================================================
// STEP 10 — OVERALL STATUS
// =====================================================================

const overallStatus =
  diagnostics.employeesRequiringReview > 0
    ? 'REVIEW_REQUIRED'
    : 'RECONCILED';


// =====================================================================
// STEP 11 — FINAL OUTPUT
// =====================================================================

return [{
  json: {

    version:
      '4.1',

    node:
      'Code — Compare People vs Payroll',

    snapshotCreatedAt:
      new Date().toISOString(),

    status:
      overallStatus,

    summary:
      diagnostics,

    payrunUpdateData:
      payrunUpdateData,

    employees:
      employees

  }
}];
