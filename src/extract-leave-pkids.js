// n8n Code node: "Extract Leave pkids1"
// ============================================================
// ZOHO PEOPLE - EXTRACT INDIVIDUAL PENDING LEAVE DAYS
// VERSION: 1.4
//
// OUTPUT RULE:
// ONE EMPLOYEE + ONE LEAVE APPLICATION + ONE LEAVE DATE
// = ONE n8n ITEM
//
// FILTER RULES:
// 1. ApprovalStatus must be "Pending"
// 2. Leave application must NOT have been applied in the
//    CURRENT CALENDAR MONTH.
// 3. Filtering is based on DateOfRequest, NOT leave_date.
//
// Example if executed in September 2026:
// DateOfRequest = 31-Aug-2026 -> INCLUDE
// DateOfRequest = 01-Sep-2026 -> EXCLUDE
// DateOfRequest = 16-Sep-2026 -> EXCLUDE
//
// Leave dates themselves may be in any month.
// ============================================================

const inputs = $input.all();
const output = [];

// ============================================================
// CURRENT CALENDAR MONTH
// ============================================================

const now = new Date();

const currentYear = now.getFullYear();
const currentMonth = now.getMonth(); // 0 = Jan, 8 = Sep

// First day of current calendar month
const currentMonthStart = new Date(
    currentYear,
    currentMonth,
    1
);

// ============================================================
// HELPER: PARSE ZOHO DATE
// Supports:
// DD-MMM-YYYY
// YYYY-MM-DD
// DD/MM/YYYY
// ============================================================

function parseZohoDate(dateStr) {

    if (!dateStr) {
        return null;
    }

    const value = String(dateStr).trim();

    // --------------------------------------------------------
    // FORMAT 1: YYYY-MM-DD
    // Example: 2026-09-16
    // --------------------------------------------------------

    let match = value.match(
        /^(\d{4})-(\d{1,2})-(\d{1,2})$/
    );

    if (match) {

        return new Date(
            Number(match[1]),
            Number(match[2]) - 1,
            Number(match[3])
        );
    }

    // --------------------------------------------------------
    // FORMAT 2: DD-MMM-YYYY
    // Example: 16-Sep-2026
    // --------------------------------------------------------

    match = value.match(
        /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/
    );

    if (match) {

        const months = {
            jan: 0,
            feb: 1,
            mar: 2,
            apr: 3,
            may: 4,
            jun: 5,
            jul: 6,
            aug: 7,
            sep: 8,
            oct: 9,
            nov: 10,
            dec: 11
        };

        const month =
            months[match[2].toLowerCase()];

        if (month !== undefined) {

            return new Date(
                Number(match[3]),
                month,
                Number(match[1])
            );
        }
    }

    // --------------------------------------------------------
    // FORMAT 3: DD/MM/YYYY
    // Example: 16/09/2026
    // --------------------------------------------------------

    match = value.match(
        /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/
    );

    if (match) {

        return new Date(
            Number(match[3]),
            Number(match[2]) - 1,
            Number(match[1])
        );
    }

    // --------------------------------------------------------
    // FALLBACK
    // --------------------------------------------------------

    const fallback = new Date(value);

    if (!isNaN(fallback.getTime())) {
        return fallback;
    }

    return null;
}

// ============================================================
// PROCESS ALL INPUTS
// ============================================================

for (const inputItem of inputs) {

    const input = inputItem.json;

    // --------------------------------------------------------
    // LOCATE ZOHO LEAVE RECORDS
    // --------------------------------------------------------

    const records =
        input?.structuredContent?.data?.response?.result?.records ??
        input?.response?.result?.records ??
        {};

    // --------------------------------------------------------
    // PROCESS EACH LEAVE APPLICATION
    // --------------------------------------------------------

    for (const [recordId, record] of Object.entries(records)) {

        // ====================================================
        // FILTER 1: ONLY PENDING APPLICATIONS
        // ====================================================

        const approvalStatus = String(
            record?.ApprovalStatus ?? ""
        ).trim();

        if (approvalStatus.toLowerCase() !== "pending") {
            continue;
        }

        // ====================================================
        // FILTER 2:
        // EXCLUDE APPLICATIONS APPLIED IN CURRENT MONTH
        // ====================================================

        const dateOfRequest = String(
            record?.DateOfRequest ?? ""
        ).trim();

        const requestDate =
            parseZohoDate(dateOfRequest);

        // ----------------------------------------------------
        // If DateOfRequest cannot be parsed, skip the record.
        // This prevents an unknown/new application from being
        // accidentally processed.
        // ----------------------------------------------------

        if (!requestDate) {
            continue;
        }

        // ----------------------------------------------------
        // INCLUDE ONLY APPLICATIONS OLDER THAN CURRENT MONTH
        //
        // Example:
        // Current month = September 2026
        //
        // 31-Aug-2026 -> requestDate < 01-Sep -> INCLUDE
        // 01-Sep-2026 -> requestDate >= 01-Sep -> EXCLUDE
        // 16-Sep-2026 -> requestDate >= 01-Sep -> EXCLUDE
        // ----------------------------------------------------

        if (requestDate >= currentMonthStart) {
            continue;
        }

        // ====================================================
        // EMPLOYEE DETAILS
        // ====================================================

        const employeeId = String(
            record?.["Employee.ID"] ?? ""
        );

        const employeeCode = String(
            record?.EmployeeId ?? ""
        );

        const employeeName = String(
            record?.Employee ?? ""
        );

        const zuid =
            record?.ZUID ?? null;

        // ====================================================
        // LEAVE DETAILS
        // ====================================================

        const leaveTypeId = String(
            record?.["Leavetype.ID"] ?? ""
        );

        const leaveType = String(
            record?.Leavetype ?? ""
        );

        const leaveCategory = String(
            record?.Type ?? ""
        );

        const unit = String(
            record?.Unit ?? ""
        );

        const applicationFrom = String(
            record?.From ?? ""
        );

        const applicationTo = String(
            record?.To ?? ""
        );

        const days =
            record?.Days ?? {};

        // ====================================================
        // SPLIT EACH INDIVIDUAL LEAVE DATE
        // ====================================================

        const dayEntries =
            Object.entries(days);

        // ----------------------------------------------------
        // If Days exists:
        // Create ONE n8n ITEM PER LEAVE DATE
        // ----------------------------------------------------

        if (dayEntries.length > 0) {

            for (
                const [leaveDate, dayDetails]
                of dayEntries
            ) {

                output.push({
                    json: {

                        // ====================================
                        // UNIQUE LEAVE APPLICATION
                        // ====================================

                        record_id:
                            String(recordId),

                        zoho_id:
                            String(
                                record?.["Zoho.ID"] ??
                                recordId
                            ),

                        // ====================================
                        // EMPLOYEE
                        // ====================================

                        employee_id:
                            employeeId,

                        employee_code:
                            employeeCode,

                        employee_name:
                            employeeName,

                        zuid:
                            zuid,

                        // ====================================
                        // LEAVE TYPE
                        // ====================================

                        leave_type_id:
                            leaveTypeId,

                        leave_type:
                            leaveType,

                        leave_category:
                            leaveCategory,

                        unit:
                            unit,

                        // ====================================
                        // INDIVIDUAL LEAVE DATE
                        // ====================================

                        leave_date:
                            String(leaveDate),

                        leave_count:
                            String(
                                dayDetails?.LeaveCount ??
                                ""
                            ),

                        start_time:
                            String(
                                dayDetails?.StartTime ??
                                ""
                            ),

                        end_time:
                            String(
                                dayDetails?.EndTime ??
                                ""
                            ),

                        // ====================================
                        // ORIGINAL APPLICATION
                        // ====================================

                        application_from:
                            applicationFrom,

                        application_to:
                            applicationTo,

                        date_of_request:
                            dateOfRequest,

                        // ====================================
                        // STATUS
                        // ====================================

                        approval_status:
                            approvalStatus,

                        // ====================================
                        // CANCELLATION
                        // ====================================

                        cancellation_reason:
                            "Cancelled automatically: pending approval before payroll run"
                    }
                });
            }
        }

        // ====================================================
        // FALLBACK:
        // APPLICATION WITHOUT DAYS
        // ====================================================

        else {

            output.push({
                json: {

                    record_id:
                        String(recordId),

                    zoho_id:
                        String(
                            record?.["Zoho.ID"] ??
                            recordId
                        ),

                    employee_id:
                        employeeId,

                    employee_code:
                        employeeCode,

                    employee_name:
                        employeeName,

                    zuid:
                        zuid,

                    leave_type_id:
                        leaveTypeId,

                    leave_type:
                        leaveType,

                    leave_category:
                        leaveCategory,

                    unit:
                        unit,

                    leave_date:
                        applicationFrom,

                    leave_count:
                        "",

                    start_time:
                        "",

                    end_time:
                        "",

                    application_from:
                        applicationFrom,

                    application_to:
                        applicationTo,

                    date_of_request:
                        dateOfRequest,

                    approval_status:
                        approvalStatus,

                    cancellation_reason:
                        "Cancelled automatically: pending approval before payroll run"
                }
            });
        }
    }
}

// ============================================================
// RETURN EACH INDIVIDUAL LEAVE DATE AS A SEPARATE n8n ITEM
// ============================================================

return output;
