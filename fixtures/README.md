# Fixtures (SAMPLE data)

Everything in this folder is **invented**. The employees are "Employee A" to "Employee F", the
offices are `Office A`, `Site B`, `Remote (WFH)` and `Office Z`, the emails use `example.com`, and the
ids are short placeholders (`EMP-001`, `PE-101`, `PR-2611`, `LV-1`), not Zoho's long numeric ids.
Every file starts with a `_comment` key that says so. The nodes ignore that key.

## The sample month

The run date is **4 Dec 2026, 14:00 IST** (`2026-12-04T08:30:00Z`), the time of the schedule
trigger. The payroll month is therefore **November 2026**:

- 30 days. 1 Nov is a Sunday, Saturdays and Sundays are weekends, so there are 21 weekdays.
- Mon 9 Nov is a full-day holiday (session 0) and Fri 13 Nov is a half-day holiday (session 2).
- Base days = 21 − 1 − 0.5 = **19.5**.

Terms used in the table: **base days** are every scheduled working day of the month (the divisor
Payroll prorates by); **working days** are the days the person was employed in that month; **LOP**
(loss of pay) is the days not paid, absence plus unpaid leave; **paid days** = working days − LOP.
A **pay run** is Payroll's batch for one month, and **Withhold Salary** is the Payroll option a person
uses to hold one employee's payout. "Held" below means the workflow flags the employee for that; it
does not withhold anything itself.

| Employee | Location | November | December so far (1–4 Dec) | What the workflow does |
|---|---|---|---|---|
| Employee A | Office A | full month, no absence | – | base 19.5, working 19.5, LOP 0, paid 19.5 |
| Employee B | Remote (WFH) | joined Mon 16 Nov | – | base 19.5, working 11, LOP 0, paid 11 |
| Employee C | Site B | 1 day absent + 0.5 day unpaid leave | absent on 2 Dec | LOP 1.5, paid 18; flagged as held |
| Employee D | Office A | 2 days of paid leave | – | LOP 0, paid 19.5 |
| Employee E | Office Z (not an allowed location) | 3 days absent | absent 1–2 Dec | filtered out; never written, never held |
| Employee F | Office A | full month | – | bank account differs in Payroll: REVIEW_REQUIRED, still written |

Salaries are round numbers (monthly gross 40,000 / 50,000 / 60,000). The workflow never reads them
for the day counts; Payroll prorates the salary itself (paid days / base days, subject to its own
rounding).

## Files

Most nodes accept two MCP response shapes (`structuredContent.data` or a JSON string in
`content[0].text`); `Extract Leave pkids1` reads only `structuredContent.data`. The fixtures hold
only the `data` part; `mcp()` in `tests/harness.mjs` wraps it in both.

| File | Shape | Read by, in the live workflow |
|---|---|---|
| `people-employees.json` | People `forms/employee/getRecords`: `response.result[]` of `{ "<record id>": [employee] }` | HTTP node `Get Employee Details all1` → `Location and Status Filter for Employee` |
| `attendance-nov.json` | People attendance summary: `summaryReport[]`, one row per employee | `MCP — Get Attendance Summary1` → `Code — Build People Snapshot` |
| `attendance-dec-to-date.json` | Same shape, 1–4 Dec | `GetCurrentMonthAttendanceSummary` → `Code — Check Current-Month Hold` |
| `shifts-nov.json` | People shift details: `data[]` of `{ empid, emailId, shiftList: { "yyyy-MM-dd": day } }` | `MCP — Get Employee Shift Details1` → `Code — Build People Snapshot` |
| `holidays-nov.json` | People holiday list: `holidays[]` | `MCP — Get Holiday List1` (collected into the snapshot; the day maths uses the shift calendar) |
| `pending-leaves.json` | People leave records: `response.result.records{ id: application }` | `Get Peopel Pending Leave Approvals` → `Extract Leave pkids1` |
| `payroll-employees.json` | Payroll `list_employees`: `{ code, employees[], page_context }` | `MCP — List All Employees (Payroll)1` → `Payroll Employee Splitter1` |
| `payroll-details.json` | Per Payroll id: the `get_employee`, `get_employee_salary` and `get_employee_statutory` responses (`{ code, employee }`) | `Get Employee Payroll ID`, `MCP — Get Employee Salary (Payroll)1`, `MCP — Get Employee Statutory Details1` → `Code — Build Payroll Snapshot Object1` |
| `payruns.json` | Payroll `list_payruns`: `{ code, payroll_runs[] }`: an off-cycle November draft (listed first), the regular November draft, October already paid | `MCP — Reuse Draft Payrun1` → `Code — Select Monthly Draft Payrun` |
| `payrun-employees.json` | Payroll `list_payrun_employees`: `{ code, employees[{ employee_id, paid_days, ... }], page_context.has_more_page }` | `MCP — List Payrun Employees (Verify Count)1` → `Code — Verify Payroll Paid Days` |

Three Payroll responses come from the scripted Payroll in `tests/harness.mjs` (`makePayroll`)
instead of a file, because they depend on what was sent:

| Response | Shape | Read by |
|---|---|---|
| `update_payrun_employee` echo | `{ code: 0, employee: { employee_id, base_days, working_days, lop_days } }` (the node also accepts `data` in place of `employee`) | `Code — Verify Payroll Paid Days`, over every run of `MCP — Update Payrun Employee1` |
| `create_payrun` | `{ code: 0, payroll_run: { payroll_run_id, type, status, pay_period_start_date } }` | `Extract Payrun ID1` |
| `list_payrun_employees` | `payrun-employees.json`, kept to the employees that were written, with `paid_days` recomputed from what was saved | `Code — Verify Payroll Paid Days` |

## Field names

Every field name was taken from what the Code nodes read (for example `expectedWorkingDays`,
`LOPDays` / `totalUnPaidOffDays`, `absentDays`, `paidLeaveDays`, `shiftList[date].isHoliday` /
`holidaySession` / `isWeekend` / `weekendSession`, `Dateofjoining`, `Employeestatus`, `LocationName`,
`Account_Number`, `bank_account_number`, `pay_period_start_date`, `has_more_page`). The nesting
around `summaryReport`, `data` (shifts) and `holidays` is free-form here because the snapshot node
searches for those keys at any depth. These are not full Zoho records: fields the workflow does not
read are left out or kept to a few for readability.

Weekend days must carry a `weekendSession`. The People snapshot node stops on a weekend day
without one ("Unknown weekend session").

## Dummy statutory and bank values

| Value | Used as |
|---|---|
| `100000000001` | UAN (universal account number for provident fund) |
| `000011112222` | bank account number in Payroll (`0000 1111 2222` in People: the comparison ignores spaces and dashes) |
| `0000-1111-3333` | Employee F's different account in Payroll |
| `ABCD0000001` | IFSC (bank branch code) |
| `XX/SMPL/0000001/000/0000001` | PF account number |

ESI (state insurance) is off for everyone, so there is no ESI number.
