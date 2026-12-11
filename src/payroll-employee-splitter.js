// n8n Code node: "Payroll Employee Splitter1"
// =====================================================================
// CODE NODE: Extract Employee IDs
// VERSION: V1.1
// PURPOSE:
//   1. Extract employees from MCP response
//   2. Exclude employees whose Date of Joining falls in CURRENT month
//   3. Output employee_id for remaining employees
//
// The MCP text is {headers,status,data:{employees}}, not {employees}
// directly; unwrap it with the shared MCP envelope extractor
// (structuredContent.data first).
// =====================================================================

function extractMcpData(itemJson) {
  if (!itemJson) return {};
  if (itemJson.structuredContent && itemJson.structuredContent.data) {
    return itemJson.structuredContent.data;
  }
  if (itemJson.content && Array.isArray(itemJson.content) && itemJson.content.length > 0) {
    const textData = itemJson.content[0]?.text;
    if (textData && typeof textData === 'object') {
      return textData;
    }
    if (textData && typeof textData === 'string') {
      try { return JSON.parse(textData); } catch (e) { /* fall through */ }
    }
  }
  if (itemJson.data) return itemJson.data;
  return itemJson;
}

const raw = extractMcpData($input.first().json);
const employees = raw.employees || [];

// ---------------------------------------------------------------------
// GET CURRENT CALENDAR YEAR + MONTH
// ---------------------------------------------------------------------

const now = new Date();

const currentYear = now.getFullYear();
const currentMonth = now.getMonth() + 1; // January = 1

// ---------------------------------------------------------------------
// FILTER OUT EMPLOYEES JOINING IN CURRENT CALENDAR MONTH
// ---------------------------------------------------------------------

const filteredEmployees = employees.filter(emp => {

  // If DOJ is missing, do not exclude the employee
  if (!emp.date_of_joining) {
    return true;
  }

  // Expected format: YYYY-MM-DD
  const parts = emp.date_of_joining.split('-');

  if (parts.length !== 3) {
    // Keep employee if date format is unexpected
    return true;
  }

  const joiningYear = Number(parts[0]);
  const joiningMonth = Number(parts[1]);

  // EXCLUDE employee when joining year + month
  // are the same as current calendar year + month
  const joinedCurrentMonth =
    joiningYear === currentYear &&
    joiningMonth === currentMonth;

  return !joinedCurrentMonth;
});

// ---------------------------------------------------------------------
// OUTPUT EMPLOYEE IDs
// ---------------------------------------------------------------------

return filteredEmployees.map(emp => ({
  json: {
    employee_id: emp.employee_id
  }
}));
