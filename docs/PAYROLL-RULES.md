# Payroll rules

Read from the Code nodes in [`src/`](../src/) and the node parameters in
`workflows/payroll-run.json`. Where a node note disagrees with the code, this file follows the code
(see [ARCHITECTURE.md](ARCHITECTURE.md#node-notes-that-are-out-of-date)).

"People" means Zoho People (HR and attendance). "Payroll" means Zoho Payroll. All examples use
made-up employees and are marked SAMPLE.

## Glossary

| Term | Meaning |
|---|---|
| Pay run | Payroll's batch for one month. It starts as a **draft**, and a person later approves and pays it. The workflow only fills in a draft. |
| Regular / off-cycle run | A regular run is the normal monthly one. Off-cycle runs (bonuses, corrections) are ignored. |
| Payroll month | The month being paid: always the calendar month before the run date. |
| Base days | The divisor for proration: every scheduled working day in the full payroll month. |
| Working days | The days the employee was employed and expected to work within the payroll month (from joining date to exit date). |
| LOP (loss of pay) | Days that are not paid: absence plus unpaid leave. Paid leave is not LOP. |
| Paid days | Working days − LOP. |
| Proration | Payroll pays the monthly salary in proportion to paid days ÷ base days. |
| Session | People's way of marking part of a day. On a holiday or weekend, session 0 is the full day; sessions 1 and 2 are the two halves, so the day is a half day. |
| Withhold Salary | A manual option on one employee inside a Payroll pay run. It holds that employee's payout. |
| CTC, monthly gross | Cost to company (yearly) and the monthly gross salary. Read from Payroll, never written. |
| PF / UAN / EPS | Provident fund (retirement savings), its universal account number, and the employee pension scheme. Read only. |
| ESI | Employees' State Insurance (health insurance for lower wages). Read only. |
| PT / LWF | Professional tax and labour welfare fund (state levies). Only their eligibility flags are read. |
| DOJ | Date of joining. |
| Employee number vs Payroll ID | The employee number is the company's own code and is used to pair People and Payroll records. The Payroll ID is Payroll's internal id, used in API calls. |
| MCP | Model Context Protocol. The workflow calls Zoho through Zoho's MCP servers as plain tool calls. |

## Payroll month and windows

| Window | From | To | Used for |
|---|---|---|---|
| Payroll month | 1st of last month | last day of last month | attendance, holidays, shift calendar, day units, draft selection |
| Hold window | 1st of the current month | the run date | the hold check |
| Pending-leave window | run date − 60 days | the run date | the leave clean-up query |

All three are computed in IST (`Asia/Kolkata`). On a scheduled run (the 4th at 14:00 IST) the
payroll month is last month and the hold window is the 1st to the 4th.

## Who is included

| Step | Rule | Node |
|---|---|---|
| People filter | `LocationName` is exactly one of the allow-list entries (`Office A`, `Remote (WFH)`, `Site B` in this export), **and** `Employeestatus` is exactly `Active`, **and** the DOJ is not in the current calendar month. A DOJ that cannot be parsed (`YYYY-MM-DD` or `DD-Mon-YYYY`) does not exclude anyone. | `Location and Status Filter for Employee` |
| People snapshot | Employees with no email are skipped. | `Code — Build People Snapshot` |
| Payroll list | `filter_by Status.Active`. | `MCP — List All Employees (Payroll)1` |
| Payroll filter | DOJ not in the current calendar month. A missing DOJ, or one that does not split into three parts on `-`, keeps the employee. | `Payroll Employee Splitter1` |
| Payroll snapshot | The dataset passed on is keyed by employee number, so only Payroll employees with an employee number go forward. | `Code — Build Payroll Snapshot Object1` |
| Pay-run rows | Every compared employee with a Payroll ID. | `Code — Compare People vs Payroll (8 Checks)1` |
| Written | Rows with People `expectedWorkingDays > 0`. Others are skipped with no error. | `Code — Map to Payrun Fields1` |

Employees who joined **during the payroll month** stay in. Their joining date shortens their
working days, not their base days. Employees who joined in the **current** month are left out on
both sides, because they have no days in the payroll month.

## Day units

`Code — Build People Snapshot` walks every date of the payroll month in the employee's People
shift calendar (`shiftList`, keyed `YYYY-MM-DD`) and gives each date a unit value. The holiday test
comes first, so a holiday on a weekend follows the holiday rule.

| Shift calendar says | Units |
|---|---|
| `isHoliday: true`, `holidaySession` 0 or missing | 0 (full holiday) |
| `isHoliday: true`, `holidaySession` 1 or 2 | 0.5 (half-day holiday) |
| `isHoliday: true`, any other session | the run stops: `Unknown holiday session` |
| `isWeekend: true`, `weekendSession` 0 | 0 (full weekend day) |
| `isWeekend: true`, `weekendSession` 1 or 2 | 0.5 (half-day weekend, for example a working Saturday morning) |
| `isWeekend: true`, any other value, **including a missing one** | the run stops: `Unknown weekend session` |
| any other day | 1 |
| date not in the shift calendar | recorded as missing |

Both flags are compared with `=== true`. The People holiday list (`MCP — Get Holiday List1`) is
not used for the units; it only feeds a count and the `holidays` list in the snapshot output.

Two sums come out of the walk:

- **full**: every date of the month;
- **eligible**: only dates from `eligibleFrom` to `eligibleTo`, where `eligibleFrom` is the DOJ if
  it falls after the 1st (else the 1st), and `eligibleTo` is the exit date if it falls before the
  month end (else the month end).

**Checks**, applied only when People's `expectedWorkingDays` for the employee is above 0:

- any missing date stops the run (`Incomplete full-month shift calendar`);
- if `eligible` differs from People's `expectedWorkingDays` by more than 0.001, the run stops
  (`Eligible shift days disagree with People attendance`).

When People expects 0 working days, neither check runs. If dates are missing,
`fullMonthWorkingDays` is `null`.

## Formulas

| Value | Formula | Source |
|---|---|---|
| Base days | `full` (the full-month units) | shift calendar |
| Working days | People `expectedWorkingDays` (checked equal to `eligible`) | attendance summary |
| LOP | `absentDays` + unpaid leave, where unpaid leave is `LOPDays`, or `totalUnPaidOffDays` when `LOPDays` is missing | attendance summary |
| Paid days | working − LOP | computed |
| Paid leave | `paidLeaveDays`, carried for information; it is not LOP | attendance summary |

There is no rounding step. Units are whole or half days, and every equality check (calendar vs
People, write echo, saved paid days) uses a tolerance of 0.001. Payroll applies its own rounding
when it prorates.

**SAMPLE (fictional, November 2026).** 30 days; 1 Nov is a Sunday; Saturdays and Sundays are full
weekend days, which leaves 21 weekdays. Mon 9 Nov is a full holiday (session 0) and Fri 13 Nov a
half-day holiday (session 2).

| Employee | Situation | Base | Working | LOP | Paid | Proration target |
|---|---|---|---|---|---|---|
| Employee A | full month, no absence | 19.5 | 19.5 | 0 | 19.5 | 19.5 / 19.5 |
| Employee B | joined Mon 16 Nov | 19.5 | 11 | 0 | 11 | 11 / 19.5 |
| Employee C | full month, 1 day absent + 0.5 day unpaid leave | 19.5 | 19.5 | 1.5 | 18 | 18 / 19.5 |
| Employee D | full month, 2 days paid leave | 19.5 | 19.5 | 0 | 19.5 | 19.5 / 19.5 |

Base days = 21 − 1 − 0.5 = 19.5 for everyone, including Employee B: the divisor stays the full
month. Employee B's working days are the weekdays from 16 to 30 Nov. People must report the same
11, or the run stops.

## What is written

`Code — Map to Payrun Fields1` turns each pay-run row into one update. Before it does, it stops the
run with `Invalid payroll day counts for <name>` if any of these holds:

- base days is `null` (incomplete calendar), or any of the three values is not a finite number;
- base ≤ 0;
- working < 0, or working > base;
- LOP < 0, or LOP > working.

Each update sends `base_days`, `working_days` and `lop_days` for one employee in the selected draft,
with `earnings`, `deductions`, `benefits` and `taxes` as empty arrays. No salary or amount is sent.

If Map produces no rows (no eligible employee with working days), n8n does not run the following
nodes, so nothing is written or verified and the pay-run branch ends without an error.

## Hold rule

`Code — Check Current-Month Hold` reads People's attendance summary for the hold window (the 1st
of the current month to the run date).

- **Who is checked:** only employees in the People snapshot, matched by employee number
  (upper-cased, spaces removed) or by email (lower-cased). Anyone else in the summary is ignored.
- **Hold days:** `absentDays` + unpaid leave (`LOPDays`, else `totalUnPaidOffDays`). Paid leave
  does not count.
- **Rule:** held when hold days ≥ 0.5.
- **Fail-safe:** the run stops if the summary has no items or no `summaryReport` array.

**What it does:**

- `Code — Map to Payrun Fields1` marks each update row `held: true` or `false`.
- Held employees are still written with their full payroll-month day counts. No node reads `held`.
- If `heldCount > 0`, the Cliq alert lists each held employee and asks a person to apply
  **Withhold Salary** in the pay run. The alert posts after the pay-run branch has ended without
  stopping the run: normally after verification, or straight away if no one was written (see
  [ARCHITECTURE.md](ARCHITECTURE.md#hold-alert-and-when-it-posts)).

The workflow does not withhold anything itself, and it does not check that a person did.

SAMPLE: on a run on 4 Dec 2026, Employee C, absent on 2 Dec, has 1 hold day and is listed for the
window 01-Dec-2026 to 04-Dec-2026. Employee C's November days (base 19.5, working 19.5, LOP 1.5)
are written as normal.

## People vs Payroll: the 8 checks

`Code — Compare People vs Payroll (8 Checks)1` pairs the two snapshots and compares eight fields.

**Pairing.** Each employee gets a key `EMP:<employee number>`, or `EMAIL:<email>` when there is no
number. A Payroll employee without a number takes the People employee's number when their emails
match. When a key finds a record on one side only, the other side is looked up by email.
`matchMethod` is `EMPLOYEE_NUMBER`, `EMAIL_FALLBACK` or `NONE`. (In the live path every Payroll
record has an employee number, because the Payroll snapshot passes on only those; see
[known limit 4](#known-limits).)

| # | Field | People | Payroll | Normalised as |
|---|---|---|---|---|
| 1 | Employee number | `EmployeeID` | `employee_number` | trimmed, upper-cased, spaces removed |
| 2 | Name | first + last name | `employee_name` (or first + last) | lower-cased, spaces collapsed |
| 3 | Email | `EmailID` | `work_mail` | lower-cased, trimmed |
| 4 | Status | `Employeestatus` | `employee_status` | lower-cased, spaces collapsed |
| 5 | Department | `Department` | `department_name` | lower-cased, spaces collapsed |
| 6 | Designation | `Designation` | `designation_name` | lower-cased, spaces collapsed |
| 7 | Date of joining | `Dateofjoining` | `date_of_joining` | `YYYY-MM-DD`; `DD-Mon-YYYY` converted; anything else compared as text |
| 8 | Bank account | `Account_Number` | `bank_account_number` or `account_number` | spaces and hyphens removed, upper-cased, kept as text |

**Field status** (each of the 8):

| Status | When | Counts as match |
|---|---|---|
| `MATCH` | both present and equal after normalising | yes |
| `BOTH_BLANK` | both empty | yes |
| `MISSING_IN_PEOPLE` | only Payroll has a value | no |
| `MISSING_IN_PAYROLL` | only People has a value | no |
| `MISMATCH` | both present, different | no |

**Employee status** (`reconciliation.status`):

| Status | When | Needs review |
|---|---|---|
| `MATCHED` | in both, no `MISMATCH` and no `MISSING_IN_*` field | no |
| `REVIEW_REQUIRED` | in both, at least one `MISMATCH` or `MISSING_IN_*` field | yes |
| `EXPECTED_INACTIVE` | People only, and People status is resigned, terminated or inactive | no |
| `MISSING_FROM_PAYROLL` | People only, any other status | yes |
| `MISSING_FROM_PEOPLE` | Payroll only | yes |

`sourceStatus` gives the raw presence: `PRESENT_IN_BOTH`, `PEOPLE_ONLY_ACTIVE`,
`PEOPLE_ONLY_INACTIVE` or `PAYROLL_ONLY`. The overall `status` is `REVIEW_REQUIRED` when any
employee needs review, otherwise `RECONCILED`.

The People filter keeps only `Active` employees, so `EXPECTED_INACTIVE` cannot occur in the live
path. Absence and leave are not treated as mismatches. Salary, statutory and payment fields are
carried in the output but not compared.

**Effect on the run:** none. Every employee with a Payroll ID gets a pay-run row whatever their
status, and the statuses are not sent anywhere. They exist only in the execution data.

## Draft pay-run selection

`Code — Select Monthly Draft Payrun` reads `list_payruns` and takes the **first** run where:

- `type` is exactly `regular`;
- `status` is exactly `draft`;
- `pay_period_start_date` starts with the payroll month (`yyyy-MM`).

Paid runs, approved runs and off-cycle runs never match. If the payroll month's regular run exists
but is no longer a draft, no draft is found and the workflow calls `create_payrun`.

`create_payrun` takes only the organisation id, so Payroll chooses the period. After a 300 s wait,
`Extract Payrun ID1` checks that the created run's `pay_period_start_date` is in the payroll month
and its status is `draft`. Otherwise the run stops with
`Created payrun is not the expected monthly draft`. A reused draft is not re-checked there; the
selection rules above already apply to it.

## Verification

`Code — Verify Payroll Paid Days` runs after every employee has been written.

1. **Response checks.** The `list_payrun_employees` response must have `code` 0. If
   `page_context.has_more_page` is set, the run stops instead of checking a partial list.
2. **Phase 1, the write echo.** For every run of `MCP — Update Payrun Employee1` (the first pass
   and any retry pass) up to the first run with no items (see limit 19), the response must have `code` 0 and an `employee_id`, or the run stops. The
   latest response per employee wins. Its `base_days`, `working_days` and `lop_days` must each be
   within 0.001 of what was sent. A missing or different value is a mismatch.
   - Mismatch with fewer than 3 retry passes done: returns `NEEDS_RETRY` with the mismatched rows
     and a wait of 120, 600 or 1,800 s. Only those employees are written again.
   - Mismatch after 3 retry passes: stops with `PAYROLL BASE/WORKING/LOP MISMATCH`.
3. **Phase 2, saved paid days.** Runs only when phase 1 is clean. For each written employee,
   Payroll's `paid_days` from `list_payrun_employees` must be within 0.001 of working − LOP. An
   employee missing from the list counts as a mismatch. Any mismatch stops the run with
   `PAYROLL PAID DAYS MISMATCH`. Nothing is undone.
4. Otherwise it returns `VERIFIED` with `employeesChecked`.

## Pending-leave clean-up

The first stage of every run cancels leave applications that are still pending and were made
before the current month.

- People is asked for `PENDING` applications in the last 60 days (`limit 200`).
- An application is cancelled only if its status is "Pending" and its `DateOfRequest` (not its leave
  dates) is before the 1st of the current month. Applications made this month are left alone.
- A request date that cannot be parsed skips the application.
- Supported request-date formats: `YYYY-MM-DD`, `DD-Mon-YYYY`, `DD/MM/YYYY`, then whatever
  JavaScript `Date` accepts.

## Known limits

Each one is pinned by a test whose name starts with `known limit:` in `tests/`, where it can be
reproduced offline. Structural limits are pinned by tests that read
`workflows/payroll-run.json`. They are described, not fixed, because this repo mirrors the
production workflow.

1. **The hold is a flag, not a withhold.** `held` is set on each update row but is not sent to
   Payroll and not read by any node. Held employees are written with their full day counts. A
   person must apply Withhold Salary, and nothing checks that it was done.
   Test: `known limit: held employee is still written with full day counts`.
2. **The hold alert posts last, and only if the pay-run branch does not stop the run.** With
   execution order v1, the pay-run branch (draft, writes, verification, up to 42 min of verify
   retries) runs before the alert branch. If that branch stops the run, no alert is sent. If it
   writes no one (see limit 18), it ends without an error and the alert still posts.
   Test: `known limit: hold alert branch runs after the pay-run branch`.
3. **Comparison results go nowhere.** `REVIEW_REQUIRED`, `MISSING_FROM_PAYROLL` and
   `MISSING_FROM_PEOPLE` do not block the run, and they are not posted or stored. An employee with
   a different bank account in People and Payroll is still written.
   Test: `known limit: REVIEW_REQUIRED employee is still written`.
4. **Payroll employees without an employee number are left out.** The Payroll snapshot passes on
   only the records keyed by employee number. Such an employee never gets a pay-run row, and their
   People record shows as `MISSING_FROM_PAYROLL`. When two Payroll records share a number, only
   the first is used.
   Test: `known limit: Payroll employee without an employee number is not written`.
5. **Zero expected working days are skipped silently.** An employee whose People attendance record
   is not found (by number or email) gets `expectedWorkingDays` 0. The calendar checks do not run
   for them, Map skips them without an error, and their entry in the draft stays as Payroll has
   it. Payroll-only employees are skipped the same way.
   Test: `known limit: employee with no attendance record is skipped silently`.
6. **Leavers are filtered out before the exit-date rule.** The People filter keeps only
   `Employeestatus === "Active"`. An employee whose status changed after leaving during the payroll
   month is removed, so the snapshot's `eligibleTo = exit date` rule never applies to them and their
   last month's days are not written.
   Test: `known limit: employee who left in the payroll month is filtered out`.
7. **No pagination.** The People employee list uses `sIndex 1`, `limit 200`. Both leave queries use
   `limit 200`, `startIndex 0`. Payroll `list_employees` uses `per_page 0`. The attendance, holiday,
   shift and `list_payruns` calls send no paging parameters. Data beyond the first page is not
   read, and no error is raised. Verification is the exception: it stops when Payroll reports
   more pages.
   Test: `known limit: list calls use fixed page sizes`.
8. **Repeated and unused calls.**
   - `Loop Over Items1` makes one pass per filtered employee. Each pass repeats the same three
     org-wide People calls with 45 s of waits, and the snapshot reads one run's output.
   - The approved-leave results are never read; that loop only sets the pass count.
   - `Loop Over Items3`'s done output carries every written employee into
     `MCP — Get Payrun (Verify)1`, `MCP — Update Payrun Employee2` and
     `MCP — List Payrun Employees (Verify Count)1`. None of them sets Execute Once, and n8n runs a
     node once per input item. Verify reads only the first item of the last node, and the other two
     outputs are not read.

   Test: `known limit: org-wide People calls repeat once per employee`.
9. **One cancel call per leave date.** `Extract Leave pkids1` emits one item per leave date, all
   with the same `record_id`, so a 3-day application is cancelled 3 times.
   Test: `known limit: one cancel call per leave date`.
10. **A cancel call is sent when nothing qualifies.** With no qualifying application,
    `alwaysOutputData` makes `Extract Leave pkids1` emit one empty item. One `cancelLeave` call then
    goes out for `.../cancel/undefined`. If the MCP node reports that as an error, its retry chain
    runs and can stop the run.
    Test: `known limit: no pending leave still sends one cancel call`.
11. **Two error loops have no counter.** People HTTP error → 30 s → token → retry, and Cliq error →
    15 s → token → retry. A lasting error that is not about the token loops until the execution
    is stopped or hits an execution timeout (the export sets none). Each Cliq pass posts the
    message again, so an error raised after the message was delivered (the 4 November failure)
    posts a duplicate alert about every 15 s.
    Test: `known limit: People and Cliq error loops have no retry counter`.
12. **The MCP retry count can restart.** The `- Retry` node keeps its count in `__retry` on the
    item. If n8n's error item carries only `{error}`, the node restores the input from `PARENTS`.
    That input has no `__retry`, so every round counts as attempt 1, and the chain never reaches
    Stop and Error. For `MCP — Update Payrun Employee1` during a verify retry pass, `PARENTS` is
    `Loop Over Items3` rather than `Wait — Retry Backoff`, so a restore would use a different item.
    If the error item keeps the input fields, the chain counts and stops as designed.
    Test: `known limit: retry count restarts when the error item has only {error}`.
13. **`create_payrun` takes no period.** If Payroll creates a draft for another month, the run stops,
    and that draft stays in Payroll.
    Test: `known limit: created draft for the wrong month stops the run`.
14. **No rollback.** A stop during verification leaves every write already made in the draft.
    Test: `known limit: paid-days mismatch stops the run without undoing writes`.
15. **Verify retry passes are not spaced.** `Wait — Retry Backoff` sends all mismatched employees to
    `MCP — Update Payrun Employee1` in one batch. The 15 s throttle runs once after the batch, not
    between employees.
    Test: `known limit: verify retry pass re-writes without per-employee spacing`.
16. **Three nodes use the server clock.** `Extract Leave pkids1`,
    `Location and Status Filter for Employee` and `Payroll Employee Splitter1` use JavaScript
    `new Date()`, which follows the UTC server clock. Between 00:00 and 05:30 IST, UTC is still on
    the previous day. On the 1st of a month, that means these three nodes see the previous month,
    while the rest of the workflow uses IST:
    - employees who joined during the payroll month are dropped on both sides and not written;
    - pending applications requested during the payroll month are not cancelled.

    The scheduled run (14:00 IST, 08:30 UTC, on the 4th) is never in this window. Only a manual
    run started between 00:00 and 05:30 IST on the 1st is affected.
    Test: `known limit: server-clock nodes see the previous month between 00:00 and 05:30 IST on the 1st`.
17. **Stop messages carry personal data.** Calendar, day-count and verification errors include
    employee names and day counts. A retry give-up message includes up to 300 characters of the
    input. All of these reach the error workflow.
    Test: `known limit: stop messages include employee names`.
18. **`Prepare Attendance Date Range1` is only a gate.** Its items are not read. If it outputs
    nothing (no snapshot employee with a joining date), nothing is written or verified, and no error
    is raised.
    Test: `known limit: Prepare Attendance Date Range output is only a gate`.
19. **A call that fails once and then recovers hides the later runs.** All 17 MCP nodes send a
    failed item to their error output (`onError: continueErrorOutput`) after their own 3 tries, so
    that run's main output has no items, and the retry chain feeds the item back as a new run.
    `Code — Verify Payroll Paid Days` and `Code — Build Payroll Snapshot Object1` read the runs of a
    node one by one and stop at the first run with no items. For `MCP — Update Payrun Employee1`,
    writes made after such a run (including retry-pass writes) are not read, so Verify returns
    `NEEDS_RETRY` for those employees and, after 3 passes, stops with
    `PAYROLL BASE/WORKING/LOP MISMATCH` although the writes succeeded. For `Get Employee Payroll ID`,
    `MCP — Get Employee Salary (Payroll)1` and `MCP — Get Employee Statutory Details1`, employees
    read after such a run are left out of the Payroll snapshot and are not written.
    Test: `known limit: a call that fails once and then recovers hides the later runs from Verify and the Payroll snapshot`.
