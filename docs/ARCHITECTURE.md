# Architecture

The workflow prepares last month's pay run in Zoho Payroll from attendance in Zoho People. It runs
as one path from the trigger to the pay-run write and its verification, plus one side branch for
the hold alert. Node names below match `workflows/payroll-run.json`. Code nodes are in `src/`
under a file name made from the node name. Payroll terms (pay run, base days, working days, LOP,
Withhold Salary) are explained in [PAYROLL-RULES.md](PAYROLL-RULES.md#glossary).

Systems used:

- **Zoho People** (HR and attendance), through its MCP server, plus one direct REST call for the
  employee list;
- **Zoho Payroll** (salaries and pay runs), through its MCP server;
- an **n8n Data Table** that holds OAuth tokens (read only, refreshed by a separate workflow);
- **Zoho Cliq** (Zoho's team chat), for the hold alert.

There is no AI or LLM step. The 17 MCP nodes are direct tool calls.

```mermaid
flowchart TD
  T[Schedule: 4th, 14:00 IST<br/>or manual] --> S1[S1 Cancel stale pending leave<br/>People]
  S1 --> S2[S2 Employee list + location/status filter<br/>People]
  S2 --> S3[S3 Attendance, holidays, shift calendar<br/>People snapshot]
  S3 --> S4[S4 Employee, salary, statutory<br/>Payroll snapshot]
  S4 --> S5[S5 8-check compare<br/>current-month hold check]
  S5 -->|first branch| S6[S6 Find or create last month's draft pay run]
  S6 --> S7[S7 Write base / working / LOP days<br/>read back and verify]
  S7 -->|mismatch| R[Re-write after 2 / 10 / 30 min] --> S7
  S5 -->|second branch, after S6-S7 finish| H{heldCount > 0?}
  H -->|yes| C[Cliq hold alert]
```

## Trigger and settings

| Item | Value |
|---|---|
| `Schedule Trigger — Monthly (4th, 2pm)` | Monthly, day 4, hour 14. |
| `When clicking ‘Execute workflow’` | Manual trigger. Feeds the same first node. |
| `settings.timezone` | `Asia/Kolkata`. The schedule fires at 14:00 IST (08:30 UTC) on the 4th. |
| `settings.executionOrder` | `v1`. When a node feeds several branches, n8n runs one branch to the end before it starts the next, topmost branch on the canvas first. |
| Other settings | `binaryMode: separate`, `callerPolicy: workflowsFromSameOwner`, `availableInMCP: true`. The export has no `errorWorkflow`; set one in your own instance to be told when a run stops. |

**Two time windows.** The payroll month is always the previous calendar month, first day to last
day. The hold window is the current month from the 1st to the run date (the 1st to the 4th on a
scheduled run).

**Clocks.** The n8n server clock is UTC. Every Luxon `DateTime` call, in expressions and in Code
nodes, uses the workflow timezone, so every date sent to People or Payroll, the payroll month, the
draft selection and the hold window are IST. `Code — Build People Snapshot` also sets
`Asia/Kolkata` explicitly. Three Code nodes use plain JavaScript `new Date()` to decide the
current month, which follows the server clock: `Extract Leave pkids1`,
`Location and Status Filter for Employee` and `Payroll Employee Splitter1`. (Three other nodes call
`new Date().toISOString()` only to timestamp their output, which does not depend on the timezone.)
See [PAYROLL-RULES.md, known limits](PAYROLL-RULES.md#known-limits)
for the one window where this matters.

## S1. Cancel stale pending leave (writes to People)

| Node | What it does |
|---|---|
| `Get Peopel Pending Leave Approvals` | People MCP `getLeaveRecords`: `approvalStatus ["PENDING"]`, `dataSelect "ALL"`, `from` today − 60 days, `to` today, `limit 200`, `startIndex 0`. |
| `Extract Leave pkids1` ([src](../src/extract-leave-pkids.js)) | Keeps a record only when `ApprovalStatus` is "Pending" (any case) and its `DateOfRequest` parses and falls before the 1st of the current month. Records whose request date cannot be parsed are skipped. Emits **one item per leave date** (`Days`), or one per record when `Days` is empty. `alwaysOutputData` is on. |
| `Split In Batches — Leaves1` → `Cancel Pending Approval Leaves` → `Wait — Throttle Leave Cancellation` (15 s) | One People MCP `cancelLeave` call per item: `INVOKE_URL /api/v2/leavetracker/leaves/records/cancel/<record_id>` with a fixed reason. `alwaysOutputData` is on. |

**Reads:** pending leave records. **Writes:** leave cancellations in People.

## S2. People employee list

| Node | What it does |
|---|---|
| `people tokens2` | Reads the People OAuth token row from the Data Table. |
| `Get Employee Details all1` | HTTP GET to People `forms/employee/getRecords` with `sIndex 1`, `limit 200`. On error: `Wait13` (30 s) → `people tokens2` → try again. |
| `Location and Status Filter for Employee` ([src](../src/location-and-status-filter.js)) | Keeps employees whose `LocationName` is on a three-entry allow-list, whose `Employeestatus` is exactly `Active`, and who did not join in the current calendar month. |
| `Loop Over Items2` → `Fetch Approved Leave Records` → `Wait — Throttle Leave Records Fetch` (15 s) | One People `getLeaveRecords` call per employee (`APPROVED`, the employee's `ZUID`, last 60 days, `limit 200`). No node reads the result; the loop only sets how many passes S3 makes. |

**Reads:** the People employee master, approved leave. **Writes:** nothing.

## S3. People attendance snapshot

| Node | What it does |
|---|---|
| `Loop Over Items1` | One pass per item from the approved-leave loop, which is normally one per filtered employee. |
| `MCP — Get Attendance Summary1` → 15 s → `MCP — Get Holiday List1` → 15 s → `MCP — Get Employee Shift Details1` → 15 s | People `getAttendanceSummary`, `listholidays` and `getEmployeeShiftDetails` for the payroll month (`dd-MMM-yyyy`). None of the three takes an employee argument: each returns the whole organisation. |
| `Code — Build People Snapshot` ([src](../src/code-build-people-snapshot.js)) | Builds one record per employee email. It joins the filtered employees to the attendance `summaryReport` and the shift calendar (`shiftList`), by employee number first and email second. Employees with no email are skipped. It then walks every day of the payroll month and computes the full-month and eligible day units. The rules are in [PAYROLL-RULES.md](PAYROLL-RULES.md#day-units). |

**Reads:** org-wide attendance summary, holiday list and shift calendar. **Writes:** nothing.

## S4. Payroll snapshot (read only)

| Node | What it does |
|---|---|
| `MCP — List All Employees (Payroll)1` | Payroll `list_employees`, `filter_by Status.Active`, `per_page 0`. |
| `Payroll Employee Splitter1` ([src](../src/payroll-employee-splitter.js)) | Unwraps the MCP response and drops employees whose `date_of_joining` is in the current calendar month. A missing or oddly formatted date keeps the employee. Outputs `{employee_id}`. |
| `Loop Over Items` → `Get Employee Payroll ID` → 15 s → `MCP — Get Employee Salary (Payroll)1` → 15 s → `MCP — Get Employee Statutory Details1` → 15 s | Payroll `get_employee`, `get_employee_salary` and `get_employee_statutory` for each employee. |
| `Code — Build Payroll Snapshot Object1` ([src](../src/code-build-payroll-snapshot.js)) | Collects the loop runs up to the first run with no items (see [known limit 19](PAYROLL-RULES.md#known-limits)) and builds one record per Payroll employee: identity, employment, work location, salary (CTC, monthly gross, monthly salary), statutory flags (PF, UAN, ESI, EPS, PT, LWF), payment mode (`direct_deposit` when Payroll gives none), bank account (only if Payroll returns one) and the raw responses. The dataset passed on is keyed by **employee number**; email and Payroll ID indexes are also output. Duplicate numbers or emails are recorded in `diagnostics`, and the first record wins. |

**Reads:** Payroll employee, salary and statutory records. **Writes:** nothing. Salary and
statutory values are carried for the comparison only; none of them is written back.

## S5. Compare and hold check

| Node | What it does |
|---|---|
| `Code — Compare People vs Payroll (8 Checks)1` ([src](../src/code-compare-people-vs-payroll.js)) | `executeOnce`. Pairs People and Payroll employees and compares 8 fields: number, name, email, status, department, designation, date of joining, bank account. Statuses are listed in [PAYROLL-RULES.md](PAYROLL-RULES.md#people-vs-payroll-the-8-checks). It also builds `payrunUpdateData`: one row for every employee with a Payroll ID, with `lopDays = absentDays + unpaidLeaveDays`. |
| `GetCurrentMonthAttendanceSummary` | People `getAttendanceSummary` from the 1st of the current month to today. |
| `Code — Check Current-Month Hold` ([src](../src/code-check-current-month-hold.js)) | Flags eligible employees with 0.5 day or more of absence plus unpaid leave in that window. Outputs `windowStart`, `windowEnd`, `heldCount`, `heldEmployees[]`, `heldByEmployeeNumber`, `heldByEmail`. |

`Code — Check Current-Month Hold` feeds two nodes from the same output:

1. `MCP — Reuse Draft Payrun1` (canvas y = 2672): the pay-run branch, S6 and S7.
2. `If — Any Employees On Hold` (canvas y = 2752): the hold-alert branch.

## S6. Draft pay run (may write to Payroll)

| Node | What it does |
|---|---|
| `MCP — Reuse Draft Payrun1` | Payroll `list_payruns` (organisation id only). |
| `Code — Select Monthly Draft Payrun` ([src](../src/code-select-monthly-draft-payrun.js)) | Picks the first run with `type` `regular`, `status` `draft` and a `pay_period_start_date` in the payroll month. Outputs `{draftFound, payroll_run_id, pay_month}`. |
| `If — Monthly Draft Exists` | True → `Extract Payrun ID1`. False → `MCP — Create Missing Draft Payrun`. |
| `MCP — Create Missing Draft Payrun` → `Wait — Let New Payrun Sync Settle` (300 s) | Payroll `create_payrun` with the organisation id only (no period). The wait gives Zoho's People-to-Payroll sync time to settle before the first write. |
| `Extract Payrun ID1` ([src](../src/extract-payrun-id.js)) | Takes the pay-run id from the selected draft or from the create response. For a created run it checks that the period starts in the payroll month and the status is `draft`. |

## S7. Write and verify (writes to Payroll)

| Node | What it does |
|---|---|
| `Prepare Attendance Date Range1` ([src](../src/prepare-attendance-date-range.js)) | Outputs one item per active snapshot employee with a joining date (`fromDate`, `toDate`). No node reads these items; the node acts only as a gate, because the next node runs only if it outputs something. |
| `Code — Map to Payrun Fields1` ([src](../src/code-map-to-payrun-fields.js)) | Reads `payrunUpdateData` and keeps rows with `expectedWorkingDays > 0`. For each, sets `base_days`, `working_days`, `lop_days`, `expected_paid_days` and `held`, after the sanity checks in [PAYROLL-RULES.md](PAYROLL-RULES.md#what-is-written). |
| `Loop Over Items3` → `MCP — Update Payrun Employee1` → `Wait — Throttle Payrun Update` (15 s) | One Payroll `update_payrun_employee` call per employee. |
| Loop done → `MCP — Get Payrun (Verify)1` → `MCP — Update Payrun Employee2` → `MCP — List Payrun Employees (Verify Count)1` | Payroll `get_payrun`, `list_payruns` (despite the node name) and `list_payrun_employees`. Only the last one's output is read. |
| `Code — Verify Payroll Paid Days` ([src](../src/code-verify-payroll-paid-days.js)) | Two-phase check; see [verification](PAYROLL-RULES.md#verification). Returns `VERIFIED`, returns `NEEDS_RETRY`, or stops the run. |
| `If — Needs Retry` → `Code — Expand Retry Payloads` → `Wait — Retry Backoff` | On `NEEDS_RETRY`: one item per mismatched employee, then a wait of 120, 600 or 1,800 s, then back into `MCP — Update Payrun Employee1`. The false output of `If — Needs Retry` is not connected, so a `VERIFIED` result ends the branch. |

### What gets written to Payroll

The body of `MCP — Update Payrun Employee1` is:

```
path:  { employee_id, payroll_run_id }
query: { organization_id }
body:  { base_days, working_days, lop_days, employee_id,
         earnings: [], deductions: [], benefits: [], taxes: [] }
```

Only the three day counts carry values. No money amount is sent: Payroll works out pay from the
salary structure it already holds, prorated by the day counts. The canvas note describes the
target as paid days ÷ base days of the monthly salary, "subject to Payroll rounding". The only
other Payroll write is `create_payrun`, and only when no draft exists for the payroll month.

The workflow never approves or pays a pay run, never withholds a salary, never changes salary or
statutory data, never deletes a draft and never undoes a write.

## Hold alert, and when it posts

| Node | What it does |
|---|---|
| `If — Any Employees On Hold` | `heldCount > 0` (strict number comparison). Only the true output is connected. |
| `cliq token` → `Cliq — Early-Month Hold Alert` | Reads the Cliq bot token from the Data Table and POSTs one message to a Cliq channel. On error: `Wait — Cliq Token Refresh (15s)` → `cliq token` → send again. |

The message lists the number of held employees and the hold window. It says their salary must be
withheld, that this run still updates their pay-run days normally, and that after the run a person
should open the pay run and use **Withhold Salary** (the "..." menu next to the employee). Then it
lists one line per employee: name, employee number and hold days.

**When it posts.** Both branches start at the same output of `Code — Check Current-Month Hold`.
With execution order v1, n8n runs the topmost branch to the end first, and `MCP — Reuse Draft
Payrun1` sits above `If — Any Employees On Hold`. So the alert branch starts only after the
pay-run branch has ended. Normally that means after all of these have finished:

1. finding or creating the draft, including the 300 s settle wait when a draft is created;
2. every employee's update, 15 s apart;
3. the read-back and verification;
4. any verify retry passes (up to 3, after 2, 10 and 30 min).

The alert is therefore the last thing the run does. It posts only if the pay-run branch ends
without stopping the run. Normally that is after verification returns `VERIFIED`. It also posts
when the branch writes nothing: if `Prepare Attendance Date Range1` or
`Code — Map to Payrun Fields1` outputs no items, n8n runs nothing after that node, the branch ends
without an error and the alert branch runs. If anything in the pay-run branch stops the run (any
of the stops listed below from S6 or S7, or an exhausted retry chain), no alert is sent. This order follows from the
connections, the canvas positions and n8n's documented v1 rule.

The alert does not depend on the pay-run write for its content: it reads only
`Code — Check Current-Month Hold`. Held employees are written like everyone else; the `held` flag
that `Code — Map to Payrun Fields1` sets is not read by any node.

## Retry layers

### 1. Node-level retry

All 17 MCP nodes have `retryOnFail` on, `maxTries 3`, `waitBetweenTries 5000` ms, and
`onError: continueErrorOutput`. After the third failed try, the item goes to the node's error
output. The two HTTP nodes have no node-level retry.

### 2. The 17 retry chains

Every MCP node's error output feeds its own four-node chain:

```
<X> - Retry (Code) → <X> - Retries Exhausted? (IF) ─true→  <X> - Stop and Error
                                                   └false→ <X> - Wait 30s → back into <X>
```

The 17 `- Retry` Code nodes are the same code; only `NODE` and `PARENTS` differ
([example](../src/retry-update-payrun-employee1.js)).

- **Rate-limit detection:** the error text matches
  `/\b429\b|rate[\s-]?limit|too many requests|quota exceeded/i`.
- **Schedules:** rate limits use `[30, 120, 1800, 3600]` s (4 retries); any other error uses
  `[30, 30, 30]` s (3 retries). The schedule is chosen from the current error, and the attempt
  counter `__retry` is shared, so a run that mixes both kinds uses the schedule entry for its
  attempt number.
- **Restore:** if the error item carries no data fields, the input is restored from the node named
  in `PARENTS`.
- **Give up:** when the attempt number passes the schedule length, the node sets `__give_up` and
  `__error`. The IF (loose type check) sends it to Stop and Error with `errorMessage = __error`.
- **Wait:** `<X> - Wait 30s` waits `__waitSeconds` (30 if missing), despite its name.

Worst case for one logical call, counting the 3 node-level tries per round:

| Error kind | Rounds | Attempts | Chain waits | Node-level waits |
|---|---|---|---|---|
| Normal | 4 | 12 | 90 s | 8 × 5 s |
| Rate limit | 5 | 15 | 5,550 s (about 92.5 min) | 10 × 5 s |

| MCP node | Tool | `PARENTS` (restore source) |
|---|---|---|
| `Get Peopel Pending Leave Approvals` | People `getLeaveRecords` | both triggers |
| `Cancel Pending Approval Leaves` | People `cancelLeave` | `Split In Batches — Leaves1` |
| `Fetch Approved Leave Records` | People `getLeaveRecords` | `Loop Over Items2` |
| `MCP — Get Attendance Summary1` | People `getAttendanceSummary` | `Loop Over Items1` |
| `MCP — Get Holiday List1` | People `listholidays` | `MCP — Get Attendance Summary1` |
| `MCP — Get Employee Shift Details1` | People `getEmployeeShiftDetails` | `MCP — Get Holiday List1` |
| `MCP — List All Employees (Payroll)1` | Payroll `list_employees` | `Code — Build People Snapshot` |
| `Get Employee Payroll ID` | Payroll `get_employee` | `Loop Over Items` |
| `MCP — Get Employee Salary (Payroll)1` | Payroll `get_employee_salary` | `Get Employee Payroll ID` |
| `MCP — Get Employee Statutory Details1` | Payroll `get_employee_statutory` | `MCP — Get Employee Salary (Payroll)1` |
| `GetCurrentMonthAttendanceSummary` | People `getAttendanceSummary` | `Code — Compare People vs Payroll (8 Checks)1` |
| `MCP — Reuse Draft Payrun1` | Payroll `list_payruns` | `Code — Check Current-Month Hold` |
| `MCP — Create Missing Draft Payrun` | Payroll `create_payrun` | `If — Monthly Draft Exists` |
| `MCP — Update Payrun Employee1` | Payroll `update_payrun_employee` | `Loop Over Items3` |
| `MCP — Get Payrun (Verify)1` | Payroll `get_payrun` | `Loop Over Items3` |
| `MCP — Update Payrun Employee2` | Payroll `list_payruns` | `MCP — Get Payrun (Verify)1` |
| `MCP — List Payrun Employees (Verify Count)1` | Payroll `list_payrun_employees` | `MCP — Update Payrun Employee2` |

### 3. The verify re-write loop

`Code — Verify Payroll Paid Days` counts how many retry passes have run (the runs of
`Code — Expand Retry Payloads`). On a base/working/LOP mismatch it returns `NEEDS_RETRY` with the
wait for the next pass:

| Retry pass | Wait before it |
|---|---|
| 1 | 120 s (2 min) |
| 2 | 600 s (10 min) |
| 3 | 1,800 s (30 min) |

A mismatch after pass 3 stops the run. A retry pass sends the mismatched employees from
`Wait — Retry Backoff` straight into `MCP — Update Payrun Employee1` as one batch. They then pass
`Wait — Throttle Payrun Update` once and return to `Loop Over Items3`. That node has no items
left, so its done output fires again, the three verify reads run again, and Verify reads every run
of the update node up to the first run with no items (see
[known limit 19](PAYROLL-RULES.md#known-limits)); the latest result per employee wins. The most a
run can spend in this loop is 2,520 s (42 min) of backoff plus the calls.

### Other error loops

| Where | Pattern |
|---|---|
| `Get Employee Details all1` (People HTTP) | Error output → `Wait13` (30 s) → `people tokens2` → request again. No counter. |
| `Cliq — Early-Month Hold Alert` | Error output → `Wait — Cliq Token Refresh (15s)` → `cliq token` → send again. No counter. Each pass posts the message again, so an error raised after delivery posts duplicate alerts. |

Neither loop ends on its own while the error lasts: only a manual stop or an execution timeout
ends it, and the exported settings set no timeout.

## Waits

All waits are Wait v1.1 nodes, in seconds.

| Wait node | Seconds | Runs |
|---|---|---|
| `Wait — Throttle Leave Cancellation` | 15 | after each cancel call (per pending-leave item) |
| `Wait — Throttle Leave Records Fetch` | 15 | after each approved-leave fetch (per filtered employee) |
| `Wait — Space Attendance-Holiday Calls` | 15 | per `Loop Over Items1` pass |
| `Wait — Space Holiday-Shift Calls` | 15 | per `Loop Over Items1` pass |
| `Wait — Throttle Attendance Loop` | 15 | per `Loop Over Items1` pass |
| `Wait — Space PayrollID-Salary Calls` | 15 | per Payroll employee |
| `Wait — Space Salary-Statutory Calls` | 15 | per Payroll employee |
| `Wait — Throttle Payroll Detail Fetch` | 15 | per Payroll employee |
| `Wait — Throttle Payrun Update` | 15 | per written employee; once per verify retry batch |
| `Wait — Let New Payrun Sync Settle` | 300 | once, only when a draft is created |
| `Wait — Retry Backoff` | 120 / 600 / 1,800 | before verify retry pass 1 / 2 / 3 |
| `<X> - Wait 30s` (17 nodes) | `__waitSeconds` | MCP retry chains (see above) |
| `Wait13` | 30 | People HTTP error loop |
| `Wait — Cliq Token Refresh (15s)` | 15 | Cliq error loop |

The 15 s waits throttle the calls to Zoho. One node note cites Zoho Payroll's rate-limit error
code 43 on the update loop. On a run with no errors, the fixed waits come to about 2 minutes per
employee who is in both systems, plus 15 s per pending-leave item, plus 300 s when a draft has to
be created.

## Where the run stops

Every stop below fails the execution, so the configured error workflow (if any) is called. Nothing
written before the stop is undone.

| Node | Condition | Message |
|---|---|---|
| 17 × `<X> - Stop and Error` | Retry schedule used up | `Node "<X>" still failing after <n> retries (30s apart)` or `(rate-limit backoff 30s/2m/30m/1h)`, then the error and `input:` with the first 300 characters of the input JSON |
| `Code — Build People Snapshot` | A holiday day's `holidaySession` is not 0, 1 or 2 | `Unknown holiday session: <name> <date>` |
| `Code — Build People Snapshot` | A weekend day's `weekendSession` is not 0, 1 or 2 (including missing) | `Unknown weekend session: <name> <date>` |
| `Code — Build People Snapshot` | People expects working days, but a date of the payroll month is missing from the shift calendar | `Incomplete full-month shift calendar: <name> missing <dates>` |
| `Code — Build People Snapshot` | Calendar eligible units differ from People `expectedWorkingDays` by more than 0.001 | `Eligible shift days disagree with People attendance: <name>, calendar=<x>, People=<y>` |
| `Code — Check Current-Month Hold` | No input items | `Current-month attendance summary returned no data — cannot safely determine payroll holds.` |
| `Code — Check Current-Month Hold` | No `summaryReport` array in the response | `Current-month attendance summary had no summaryReport data — cannot safely determine payroll holds.` |
| `Code — Select Monthly Draft Payrun` | `list_payruns` returned a non-zero `code` | Zoho's message, or `Cannot list payruns` |
| `Extract Payrun ID1` | No pay-run id | Zoho's message, or `Missing payrun ID` |
| `Extract Payrun ID1` | A created run is not in the payroll month or not a draft | `Created payrun is not the expected monthly draft` |
| `Code — Map to Payrun Fields1` | No pay-run id | `Missing payrun ID` |
| `Code — Map to Payrun Fields1` | Day counts fail the sanity checks | `Invalid payroll day counts for <name>` |
| `Code — Verify Payroll Paid Days` | `list_payrun_employees` returned a non-zero `code` | Zoho's message, or `Payroll verification failed` |
| `Code — Verify Payroll Paid Days` | `page_context.has_more_page` is set | `Payroll verification is incomplete: more employee pages exist` |
| `Code — Verify Payroll Paid Days` | Any update response (any pass) has a non-zero `code` | Zoho's message, or `Payroll employee update failed` |
| `Code — Verify Payroll Paid Days` | An update response has no `employee_id` | `Payroll employee update response missing identity` |
| `Code — Verify Payroll Paid Days` | Base/working/LOP still differ after 3 retry passes | `PAYROLL BASE/WORKING/LOP MISMATCH (still wrong after 3 retries, waits 2m/10m/30m): <JSON>` |
| `Code — Verify Payroll Paid Days` | Saved `paid_days` ≠ working − LOP | `PAYROLL PAID DAYS MISMATCH — saved Payroll values need review; this check does not undo updates: <JSON>` |

`Location and Status Filter for Employee` has no deliberate stop, but it reads
`response.result` from the People response directly. A response without it fails the node with a
JavaScript error.

## Personal data at runtime

Nothing personal is stored in the workflow file. At runtime, the execution data holds People and
Payroll records: names, emails, employee numbers, bank account numbers and IFSC codes, salary
figures, UAN, PF and ESI numbers. Several stop messages include employee names and day counts, and
a retry give-up message includes up to 300 characters of the failing input. All of these reach the
error workflow. The Cliq alert posts names, employee numbers and hold days to a channel.

## Node notes that are out of date

Node `notes` and the sticky note are kept as they are in production, apart from the placeholders
below and neutral wording in the notes of `Wait — Throttle Payrun Update` and
`Wait — Let New Payrun Sync Settle`. Some no longer match the code or the connections:

| Node | Note says | Actually |
|---|---|---|
| `Code — Check Current-Month Hold` | held employees are excluded from this run's pay-run update by `Code — Map to Payrun Fields1` | Map writes them with their full day counts and only sets `held: true`, which no node reads. The Cliq message itself says the run "still updates their pay run days normally". |
| `Code — Expand Retry Payloads` | feeds mismatched employees back into `Loop Over Items3` / the update node "for exactly one retry attempt" | up to 3 retry passes, after 2, 10 and 30 min; `Wait — Retry Backoff` connects straight to `MCP — Update Payrun Employee1` |
| `Wait — Throttle Payrun Update` | "3s gap" | the node waits 15 s |
| `Wait — Throttle Payroll Detail Fetch` | the loop makes 2 Payroll calls per employee (salary + statutory) | 3 calls: `get_employee`, `get_employee_salary`, `get_employee_statutory` |
| Sticky note `Note — Payroll Paid Days Must Match` | base/working/LOP mismatches "fail the run" | a base/working/LOP mismatch first triggers up to 3 re-write passes; only a mismatch after that, or a paid-days mismatch, stops the run |

Node names that do not describe the node:

- `MCP — Update Payrun Employee2` calls `list_payruns`.
- `MCP — List Payrun Employees (Verify Count)1` is used to check paid days, not a count.
- `Prepare Attendance Date Range1`'s items are not read, and it labels the People `Zoho_ID` as
  `erecno`.
- "Peopel" in `Get Peopel Pending Leave Approvals` and its 4 retry-chain nodes is a typo kept so
  names match production.

## Placeholders

| Placeholder | Where |
|---|---|
| `YOUR_ORG_ID` | Payroll `organization_id` in the `query_params` of the 10 Payroll MCP nodes |
| `https://YOUR-ZOHO-MCP-ENDPOINT/mcp/YOUR_KEY/message` | `endpointUrl` of all 17 MCP nodes |
| `https://cliq.zoho.com/company/YOUR_CLIQ_ORG/api/v2/channelsbyname/YOUR_CHANNEL/message` | `Cliq — Early-Month Hold Alert` URL |
| `#YOUR_CHANNEL` | the Cliq node's note |
| `YOUR_DATA_TABLE_ID`, `YOUR_TOKEN_TABLE` | `people tokens2` and `cliq token` |
| `YOUR_PEOPLE_TOKEN_ROW_ID`, `YOUR_CLIQ_TOKEN_ROW_ID` | the token row filters, and the `cliq token` note |
| `Office A`, `Remote (WFH)`, `Site B` | `allowedLocations` in `Location and Status Filter for Employee` |
| "Cancelled automatically: pending approval before payroll run" | the cancel reason in `Cancel Pending Approval Leaves` and `Extract Leave pkids1` |
| "Example employee (SAMPLE)" | the worked example in the sticky note, replaced with the SAMPLE Employee B case (19.5 base days, 11 eligible) |
| "Monthly Payroll Run (Zoho People → Zoho Payroll)" | the workflow name |

The People REST host in `Get Employee Details all1` is Zoho's public API host. Use the host for
your own data centre.
