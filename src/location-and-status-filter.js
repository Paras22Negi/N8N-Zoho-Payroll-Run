// n8n Code node: "Location and Status Filter for Employee"
// =====================================================================
// LOCATION AND STATUS FILTER FOR EMPLOYEE - V2.0
// =====================================================================
// Filters:
// 1. Employee must belong to an allowed location
// 2. Employee must have status = Active
// 3. Employee must NOT have joined in the current calendar month
// =====================================================================

const rawResult = $input.first().json.response.result;

const allowedLocations = [
  "Office A",
  "Remote (WFH)",
  "Site B"
];

const allEmployees = [];

// =====================================================================
// CURRENT CALENDAR MONTH / YEAR
// =====================================================================

const now = new Date();

const currentYear = now.getFullYear();
const currentMonth = now.getMonth() + 1;


// =====================================================================
// HELPER: PARSE ZOHO PEOPLE DATE
// Supports:
// 16-Sep-2026
// 2026-09-16
// =====================================================================

function parseZohoDate(dateStr) {

  if (!dateStr) {
    return null;
  }

  const value = String(dateStr).trim();

  // ---------------------------------------------------------------
  // FORMAT: YYYY-MM-DD
  // ---------------------------------------------------------------

  const isoMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);

  if (isoMatch) {
    return {
      year: Number(isoMatch[1]),
      month: Number(isoMatch[2]),
      day: Number(isoMatch[3])
    };
  }


  // ---------------------------------------------------------------
  // FORMAT: DD-MMM-YYYY
  // Example: 16-Sep-2026
  // ---------------------------------------------------------------

  const months = {
    Jan: 1,
    Feb: 2,
    Mar: 3,
    Apr: 4,
    May: 5,
    Jun: 6,
    Jul: 7,
    Aug: 8,
    Sep: 9,
    Oct: 10,
    Nov: 11,
    Dec: 12
  };

  const parts = value.split('-');

  if (parts.length === 3 && months[parts[1]]) {
    return {
      year: Number(parts[2]),
      month: months[parts[1]],
      day: Number(parts[0])
    };
  }

  return null;
}


// =====================================================================
// PROCESS EMPLOYEES
// =====================================================================

for (const recordGroup of rawResult) {

  for (const employeeId in recordGroup) {

    const empArray = recordGroup[employeeId];

    for (const emp of empArray) {

      // -------------------------------------------------------------
      // FILTER 1: ALLOWED LOCATION
      // -------------------------------------------------------------

      const locationAllowed =
        allowedLocations.includes(emp.LocationName);


      // -------------------------------------------------------------
      // FILTER 2: ACTIVE EMPLOYEE
      // -------------------------------------------------------------

      const isActive =
        emp.Employeestatus === "Active";


      // -------------------------------------------------------------
      // FILTER 3: EXCLUDE CURRENT MONTH JOINERS
      // -------------------------------------------------------------

      const doj = parseZohoDate(emp.Dateofjoining);

      let joinedCurrentMonth = false;

      if (doj) {
        joinedCurrentMonth =
          doj.year === currentYear &&
          doj.month === currentMonth;
      }


      // -------------------------------------------------------------
      // FINAL FILTER
      // -------------------------------------------------------------

      if (
        locationAllowed &&
        isActive &&
        !joinedCurrentMonth
      ) {
        allEmployees.push({
          json: emp
        });
      }

    }
  }
}


// =====================================================================
// RETURN FILTERED EMPLOYEES
// =====================================================================

return allEmployees;
