// n8n Code node: "Code — Build Payroll Snapshot Object1"
// =====================================================================
// NODE: Code — Build Payroll Snapshot Object1
// VERSION: 4.0
// =====================================================================
//
// PURPOSE:
// Build a complete Zoho Payroll employee snapshot from:
//
//   1. Get Employee Payroll ID
//   2. MCP — Get Employee Salary (Payroll)1
//   3. MCP — Get Employee Statutory Details1
//
// WHAT THIS NODE OUTPUTS:
// - Employee Number is preserved as PRIMARY cross-system identifier.
// - Email remains available as secondary/fallback identifier.
// - Payroll ID retained for Payroll API operations.
// - Preserves additional employment fields.
// - Preserves work-location information.
// - Preserves additional statutory information.
// - Preserves benefits returned by Payroll.
// - Preserves complete raw Basic / Salary / Statutory records.
// - Creates indexes by Employee Number, Email and Payroll ID.
// - Does NOT invent bank account information if Payroll does not return it.
// =====================================================================


// =====================================================================
// STEP 1 — GET ALL RUN ITEMS
// =====================================================================

function getAllRunItems(nodeName) {
  let all = [];
  let i = 0;

  while (true) {
    let runItems;

    try {
      runItems = $items(nodeName, 0, i);
    } catch (e) {
      break;
    }

    if (!runItems || runItems.length === 0) {
      break;
    }

    all = all.concat(runItems);
    i++;
  }

  return all;
}


// =====================================================================
// STEP 2 — FETCH ALL SOURCE NODE ITEMS
// =====================================================================

const basicItems = getAllRunItems('Get Employee Payroll ID');

const salaryItems = getAllRunItems(
  'MCP — Get Employee Salary (Payroll)1'
);

const statutoryItems = getAllRunItems(
  'MCP — Get Employee Statutory Details1'
);


// =====================================================================
// STEP 3 — MCP DATA EXTRACTOR
// =====================================================================

function extractMcpData(itemJson) {

  if (!itemJson) {
    return {};
  }

  // --------------------------------------------------
  // MCP structuredContent format
  // --------------------------------------------------

  if (
    itemJson.structuredContent &&
    itemJson.structuredContent.data
  ) {
    return itemJson.structuredContent.data;
  }


  // --------------------------------------------------
  // MCP content array format
  // --------------------------------------------------

  if (
    itemJson.content &&
    Array.isArray(itemJson.content) &&
    itemJson.content.length > 0
  ) {

    const textData = itemJson.content[0]?.text;

    if (
      textData &&
      typeof textData === 'object'
    ) {
      return textData;
    }

    if (
      textData &&
      typeof textData === 'string'
    ) {

      try {
        return JSON.parse(textData);
      } catch (e) {
        // Continue to fallback
      }
    }
  }


  // --------------------------------------------------
  // Already unwrapped data
  // --------------------------------------------------

  if (itemJson.data) {
    return itemJson.data;
  }

  return itemJson;
}


// =====================================================================
// STEP 4 — HELPER FUNCTIONS
// =====================================================================

function cleanString(value) {

  if (
    value === null ||
    value === undefined
  ) {
    return '';
  }

  return String(value).trim();
}


function cleanEmail(value) {

  return cleanString(value)
    .toLowerCase();
}


function normalizeEmployeeNumber(value) {

  return cleanString(value)
    .toUpperCase();
}


function firstAvailable(...values) {

  for (const value of values) {

    if (
      value !== undefined &&
      value !== null &&
      value !== ''
    ) {
      return value;
    }
  }

  return '';
}


// =====================================================================
// STEP 5 — INDEX SALARY RECORDS BY PAYROLL EMPLOYEE ID
// =====================================================================

const salaryByEmployeeId = {};

for (const item of salaryItems) {

  const raw = extractMcpData(item.json);

  const employee =
    raw.employee ||
    raw.data?.employee ||
    {};

  const employeeId =
    cleanString(employee.employee_id);

  if (!employeeId) {
    continue;
  }

  salaryByEmployeeId[employeeId] = employee;
}


// =====================================================================
// STEP 6 — INDEX STATUTORY RECORDS BY PAYROLL EMPLOYEE ID
// =====================================================================

const statutoryByEmployeeId = {};

for (const item of statutoryItems) {

  const raw = extractMcpData(item.json);

  const employee =
    raw.employee ||
    raw.data?.employee ||
    {};

  const employeeId =
    cleanString(employee.employee_id);

  if (!employeeId) {
    continue;
  }

  statutoryByEmployeeId[employeeId] = employee;
}


// =====================================================================
// STEP 7 — INITIALIZE OUTPUT INDEXES
// =====================================================================

// Primary cross-system index
const employeesByEmployeeNumber = {};

// Secondary lookup index
const employeesByEmail = {};

// Payroll-specific lookup index
const employeesByPayrollId = {};


// =====================================================================
// STEP 8 — DIAGNOSTICS
// =====================================================================

const diagnostics = {

  basicItems: basicItems.length,
  salaryItems: salaryItems.length,
  statutoryItems: statutoryItems.length,

  basicEmployeesFound: 0,

  employeesBuilt: 0,

  employeesWithEmployeeNumber: 0,
  employeesWithoutEmployeeNumber: 0,

  employeesWithEmail: 0,
  employeesWithoutEmail: 0,

  salaryMatches: 0,
  salaryMissing: 0,

  statutoryMatches: 0,
  statutoryMissing: 0,

  duplicateEmployeeNumbers: [],
  duplicateEmails: [],

  skippedEmployees: []
};


// =====================================================================
// STEP 9 — BUILD COMPLETE PAYROLL SNAPSHOT
// =====================================================================

for (const item of basicItems) {

  const basicRaw =
    extractMcpData(item.json);

  const basic =
    basicRaw.employee ||
    basicRaw.data?.employee ||
    {};

  const payrollId =
    cleanString(basic.employee_id);


  // --------------------------------------------------
  // Payroll ID is mandatory
  // --------------------------------------------------

  if (!payrollId) {

    diagnostics.skippedEmployees.push({
      reason: 'Missing payroll employee_id'
    });

    continue;
  }

  diagnostics.basicEmployeesFound++;


  // ===================================================================
  // MATCH SALARY
  // ===================================================================

  const salary =
    salaryByEmployeeId[payrollId] ||
    {};

  if (salaryByEmployeeId[payrollId]) {
    diagnostics.salaryMatches++;
  } else {
    diagnostics.salaryMissing++;
  }


  // ===================================================================
  // MATCH STATUTORY
  // ===================================================================

  const statutory =
    statutoryByEmployeeId[payrollId] ||
    {};

  if (statutoryByEmployeeId[payrollId]) {
    diagnostics.statutoryMatches++;
  } else {
    diagnostics.statutoryMissing++;
  }


  // ===================================================================
  // IDENTIFIERS
  // ===================================================================

  const employeeNumber = normalizeEmployeeNumber(
    firstAvailable(
      basic.employee_number,
      salary.employee_number,
      statutory.employee_number
    )
  );


  const email = cleanEmail(
    firstAvailable(
      basic.work_mail,
      salary.work_mail,
      statutory.work_mail
    )
  );


  // --------------------------------------------------
  // Employee number diagnostics
  // --------------------------------------------------

  if (employeeNumber) {

    diagnostics.employeesWithEmployeeNumber++;

  } else {

    diagnostics.employeesWithoutEmployeeNumber++;

  }


  // --------------------------------------------------
  // Email diagnostics
  // --------------------------------------------------

  if (email) {

    diagnostics.employeesWithEmail++;

  } else {

    diagnostics.employeesWithoutEmail++;

  }


  // ===================================================================
  // NAME
  // ===================================================================

  const generatedName = cleanString(
    `${basic.first_name || ''} ${basic.last_name || ''}`
  );

  const employeeName = cleanString(
    firstAvailable(
      basic.employee_name,
      salary.employee_name,
      statutory.employee_name,
      generatedName
    )
  );


  // ===================================================================
  // WORK LOCATION
  // ===================================================================

  const workLocationDetails =
    basic.work_location_details ||
    salary.work_location_details ||
    statutory.work_location_details ||
    {};


  // ===================================================================
  // BENEFITS
  // ===================================================================

  const benefits =
    Array.isArray(basic.benefits)
      ? basic.benefits
      : Array.isArray(salary.benefits)
        ? salary.benefits
        : Array.isArray(statutory.benefits)
          ? statutory.benefits
          : [];


  // ===================================================================
  // BANK ACCOUNT
  //
  // IMPORTANT:
  // Do not manufacture a bank account number.
  // It will remain blank unless one of the Payroll APIs actually
  // provides the field.
  // ===================================================================

  const bankAccountNumber = cleanString(
    firstAvailable(
      basic.bank_account_number,
      salary.bank_account_number,
      statutory.bank_account_number,
      basic.account_number,
      salary.account_number,
      statutory.account_number
    )
  );


  // ===================================================================
  // BUILD EMPLOYEE OBJECT
  // ===================================================================

  const employeeObject = {

    // ================================================================
    // IDENTIFICATION
    // ================================================================

    identification: {

      payrollId: payrollId,

      employeeNumber: employeeNumber,

      name: employeeName,

      email: email

    },


    // ================================================================
    // EMPLOYMENT
    // ================================================================

    employment: {

      status: cleanString(
        firstAvailable(
          basic.employee_status,
          salary.employee_status,
          statutory.employee_status
        )
      ),

      employeeType: cleanString(
        firstAvailable(
          basic.employee_type,
          salary.employee_type,
          statutory.employee_type
        )
      ),

      department: cleanString(
        firstAvailable(
          basic.department_name,
          salary.department_name,
          statutory.department_name
        )
      ),

      designation: cleanString(
        firstAvailable(
          basic.designation_name,
          salary.designation_name,
          statutory.designation_name
        )
      ),

      doj: cleanString(
        firstAvailable(
          basic.date_of_joining,
          salary.date_of_joining,
          statutory.date_of_joining
        )
      ),

      lastWorkingDate: cleanString(
        firstAvailable(
          basic.last_working_date,
          salary.last_working_date,
          statutory.last_working_date
        )
      ),

      priorPayroll: firstAvailable(
        basic.prior_payroll,
        salary.prior_payroll,
        statutory.prior_payroll
      )

    },


    // ================================================================
    // WORK LOCATION
    // ================================================================

    workLocation: {

      workLocationId: cleanString(
        firstAvailable(
          workLocationDetails.work_location_id,
          basic.work_location_id,
          salary.work_location_id,
          statutory.work_location_id
        )
      ),

      workLocationName: cleanString(
        firstAvailable(
          workLocationDetails.work_location_name,
          basic.work_location_name,
          salary.work_location_name,
          statutory.work_location_name
        )
      ),

      stateCode: cleanString(
        firstAvailable(
          workLocationDetails.state_code,
          basic.state_code,
          salary.state_code,
          statutory.state_code
        )
      )

    },


    // ================================================================
    // SALARY
    // ================================================================

    salary: {

      ctc:
        salary.ctc ??
        basic.ctc ??
        0,

      monthlyGross:
        salary.monthly_gross_amount ??
        basic.monthly_gross_amount ??
        0,

      monthlySalary:
        salary.monthly_salary ??
        basic.monthly_salary ??
        0

    },


    // ================================================================
    // STATUTORY
    // ================================================================

    statutory: {

      isPfEligible:
        statutory.is_eligible_for_pf ??
        basic.is_eligible_for_pf ??
        false,

      uan: cleanString(
        firstAvailable(
          statutory.uan,
          basic.uan
        )
      ),

      pfAccountNumber: cleanString(
        firstAvailable(
          statutory.pf_account_number,
          basic.pf_account_number
        )
      ),

      isEsiEligible:
        statutory.is_eligible_for_esi ??
        basic.is_eligible_for_esi ??
        false,

      esiNumber: cleanString(
        firstAvailable(
          statutory.esi_number,
          basic.esi_number
        )
      ),

      isEligibleForEps:
        statutory.is_eligible_for_eps ??
        basic.is_eligible_for_eps ??
        false,

      canContributeToEpsOnHigherWages:
        statutory.can_contribute_to_eps_on_higher_wages ??
        basic.can_contribute_to_eps_on_higher_wages ??
        false,

      isEligibleForPt:
        statutory.is_eligible_for_pt ??
        basic.is_eligible_for_pt ??
        false,

      isEligibleForLwf:
        statutory.is_eligible_for_lwf ??
        basic.is_eligible_for_lwf ??
        false

    },


    // ================================================================
    // PAYMENT / BANK
    // ================================================================

    payment: {

      paymentMode: cleanString(
        firstAvailable(
          basic.payment_mode,
          salary.payment_mode,
          statutory.payment_mode,
          'direct_deposit'
        )
      ),

      bankAccountNumber: bankAccountNumber

    },


    // ================================================================
    // BENEFITS
    // ================================================================

    benefits: benefits,


    // ================================================================
    // SHORT-NAME FIELDS
    //
    // Flat copies of the main fields under short names
    // (payrollId, employeeNumber, name, email, status, ...).
    // ================================================================

    payrollId: payrollId,

    employeeNumber: employeeNumber,

    name: employeeName,

    email: email,

    status: cleanString(
      firstAvailable(
        basic.employee_status,
        salary.employee_status,
        statutory.employee_status
      )
    ),

    department: cleanString(
      firstAvailable(
        basic.department_name,
        salary.department_name,
        statutory.department_name
      )
    ),

    designation: cleanString(
      firstAvailable(
        basic.designation_name,
        salary.designation_name,
        statutory.designation_name
      )
    ),

    doj: cleanString(
      firstAvailable(
        basic.date_of_joining,
        salary.date_of_joining,
        statutory.date_of_joining
      )
    ),

    ctc:
      salary.ctc ??
      basic.ctc ??
      0,

    monthlyGross:
      salary.monthly_gross_amount ??
      basic.monthly_gross_amount ??
      0,

    monthlySalary:
      salary.monthly_salary ??
      basic.monthly_salary ??
      0,

    isPfEligible:
      statutory.is_eligible_for_pf ??
      basic.is_eligible_for_pf ??
      false,

    uan: cleanString(
      firstAvailable(
        statutory.uan,
        basic.uan
      )
    ),

    isEsiEligible:
      statutory.is_eligible_for_esi ??
      basic.is_eligible_for_esi ??
      false,

    esiNumber: cleanString(
      firstAvailable(
        statutory.esi_number,
        basic.esi_number
      )
    ),

    paymentMode: cleanString(
      firstAvailable(
        basic.payment_mode,
        salary.payment_mode,
        statutory.payment_mode,
        'direct_deposit'
      )
    ),

    bankAccountNumber: bankAccountNumber,


    // ================================================================
    // RAW SOURCE DATA
    //
    // Retained so later nodes can access any Payroll API field without
    // having to modify this node every time a new field is required.
    // ================================================================

    rawSources: {

      basic: basic,

      salary: salary,

      statutory: statutory

    }

  };


  // ===================================================================
  // PRIMARY INDEX — EMPLOYEE NUMBER
  // ===================================================================

  if (employeeNumber) {

    if (employeesByEmployeeNumber[employeeNumber]) {

      diagnostics.duplicateEmployeeNumbers.push({
        employeeNumber: employeeNumber,
        payrollId: payrollId,
        email: email
      });

    } else {

      employeesByEmployeeNumber[employeeNumber] =
        employeeObject;

    }

  }


  // ===================================================================
  // SECONDARY INDEX — EMAIL
  // ===================================================================

  if (email) {

    if (employeesByEmail[email]) {

      diagnostics.duplicateEmails.push({
        email: email,
        payrollId: payrollId,
        employeeNumber: employeeNumber
      });

    } else {

      employeesByEmail[email] =
        employeeObject;

    }

  }


  // ===================================================================
  // PAYROLL ID INDEX
  // ===================================================================

  employeesByPayrollId[payrollId] =
    employeeObject;


  diagnostics.employeesBuilt++;
}


// =====================================================================
// STEP 10 — FINAL OUTPUT
// =====================================================================

return [{
  json: {

    version: '4.0',

    snapshotCreatedAt:
      new Date().toISOString(),

    totalEmployees:
      diagnostics.employeesBuilt,

    primaryMatchingKey:
      'employeeNumber',

    fallbackMatchingKey:
      'email',

    diagnostics: diagnostics,


    // ================================================================
    // PRIMARY DATASET
    // ================================================================

    employees:
      employeesByEmployeeNumber,


    // ================================================================
    // EXPLICIT INDEXES
    // ================================================================

    employeesByEmployeeNumber:
      employeesByEmployeeNumber,

    employeesByEmail:
      employeesByEmail,

    employeesByPayrollId:
      employeesByPayrollId

  }
}];
