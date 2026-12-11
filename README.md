# Monthly Payroll Run (n8n: Zoho People → Zoho Payroll)

demo:


https://github.com/user-attachments/assets/2af8269b-3996-4ca7-bf4c-3257bd7c23c6



An n8n workflow that prepares last month's payroll in Zoho Payroll from the attendance recorded in
Zoho People, for a company in India. On the 4th of every month at 14:00 India Standard Time (IST,
UTC+5:30), the workflow:

1. **cleans up and collects attendance.** It cancels leave requests that were made before this
   month (looking back 60 days) and are still waiting for approval. It then reads, for each
   employee, how many days they were scheduled to work last month, how many they were absent, and
   how many days they took as unpaid leave.
2. **works out the day counts and checks them.** For each employee it calculates the month's
   scheduled days, the days they were employed, and the days not paid. It compares the employee
   records in People and Payroll (8 fields: employee number, name, email, status, department,
   designation, joining date, bank account), and checks who has been absent or on unpaid leave
   since the 1st of this month.
3. **writes the day counts into last month's draft payroll and reads them back.** It sends only day
   counts, never amounts: Payroll works out each salary from them. Every value is read back and
   compared with what was sent. If anyone was absent early this month, a chat message in Zoho Cliq
   asks a person to hold that employee's salary by hand.

The workflow never approves or pays the payroll. A person reviews and approves it in Zoho Payroll.
Every value written is read back and checked; a mismatch is re-written, and if it persists the run
stops with an error instead of finishing "green" (n8n's success state).

**In production:** two scheduled monthly runs, on 4 November 2026 (October payroll) and
4 December 2026 (November payroll). The first live run surfaced the issues described in
[Production issues and fixes](#production-issues-and-fixes); they were fixed by 6 November, and the
December run completed without issues.

<details>
<summary><b>Indian payroll terms used here</b></summary>

| Term | Meaning |
|---|---|
| Pay run | Payroll's batch for one month. It starts as a **draft**; a person later approves and pays it. The workflow only fills in a draft. |
| Regular / off-cycle run | A regular run is the normal monthly one. Off-cycle runs (bonuses, corrections) are ignored. |
| Payroll month | The month being paid: always the calendar month before the run date. |
| Base days | Every scheduled workday in the whole payroll month on the employee's shift calendar, whether or not they were employed yet. This is the divisor Payroll uses to scale the salary. |
| Working days | The part of those days on which the employee was actually employed (shorter for someone who joined or left mid-month). |
| LOP (loss of pay) | Days that are not paid: absence plus unpaid leave. Paid leave is not LOP. |
| Paid days | Working days − LOP. Payroll prorates the salary by paid days ÷ base days (subject to Payroll's own rounding). |
| Monthly gross | The full monthly salary before deductions. |
| Echo | The base, working and LOP days that Payroll's update response says it saved. |
| Stop and Error | An n8n node that ends the execution with an error message. |
| Half-day session | People's way of marking part of a day. A holiday or weekend marked session 0 is off all day and counts 0. Session 1 or 2 means only the first or second half is off, so the day counts 0.5. |
| Withhold Salary | A manual option on one employee inside a Payroll pay run. It holds back that employee's payout. |
| Statutory details: PF / UAN | Provident fund (retirement savings) and its universal account number. Read only. |
| ESI | Employees' State Insurance (health insurance for lower wages). Read only. |
| PT / LWF | Professional tax and labour welfare fund (state levies). Only their eligibility flags are read. |

Zoho People is the HR and attendance system, Zoho Payroll the salary system, Zoho Cliq Zoho's team
chat. MCP (Model Context Protocol) servers are how the workflow calls Zoho's APIs, as plain tool
calls. There is no AI step. The full glossary is in
[docs/PAYROLL-RULES.md](docs/PAYROLL-RULES.md#glossary).
</details>

## What happens in one run

```mermaid
flowchart TD
  T[Schedule: 4th, 14:00 IST<br/>or manual] --> A[Cancel stale pending leave<br/>People]
  A --> B[Employee list, filtered by<br/>location and Active status]
  B --> C[Attendance, holidays, shift calendar<br/>People snapshot]
  C --> D[Employee, salary, statutory details<br/>Payroll snapshot, read only]
  D --> E[8-check People vs Payroll compare<br/>+ this month's absence check]
  E -->|first branch| F[Find last month's draft pay run<br/>or create one]
  F --> G[Write base / working / LOP days<br/>one employee every 15 s]
  G --> V[Read back and verify]
  V -->|echo mismatch: saved days<br/>differ from those sent| R[Re-write after 2 / 10 / 30 min] --> V
  V -->|still wrong after 3 re-writes,<br/>or saved paid days wrong| X[Verify fails with an error:<br/>run ends, no Cliq alert]
  E -->|second branch, after the first ends| H{anyone absent or on<br/>unpaid leave this month?}
  H -->|yes| Q[Cliq alert: apply<br/>Withhold Salary by hand]
```

The workflow has 126 nodes: 30 Code, 30 Wait, 20 IF, 17 MCP, 17 Stop and Error, 5 Loop Over
Items (Split In Batches), 2 HTTP, 2 Data Table, 2 triggers and a sticky note. Most of the size
comes from throttling (15 s waits between Zoho calls in the per-employee loops) and from a retry
chain behind every one of the 17 MCP calls.

## Run it locally (no Zoho, no n8n, no API keys)

The files in `src/` are the workflow's 30 Code nodes. Their logic is as in production; only
placeholder values and a few comments differ. `tests/harness.mjs` gives them the `$('Node')`,
`$items`, `$input`, `items`, `DateTime` and `Date` objects n8n normally provides, so they run in
plain Node with the clock frozen. Request bodies, the pay-run update and the Cliq message are rendered from the expressions in
`workflows/payroll-run.json` itself, and a test checks that every `src/` file still equals its
Code node in that file. All data is SAMPLE data (see [fixtures/](fixtures/)).

```bash
node --test                      # 44 tests
node scripts/demo.mjs            # all 7 scenarios
node scripts/demo.mjs hold       # one scenario
```

Node 20 or newer, no `npm install` needed. The scenarios are `clean`, `half-day`,
`mid-month-joiner`, `hold`, `stale-echo`, `zero-employees` and `midnight-ist`.

The sample month is November 2026, run on 4 Dec 2026 at 14:00 IST: 21 weekdays, one full-day
holiday and one half-day holiday, so 19.5 base days. An excerpt of what the `hold` scenario prints
when Employee C was absent on 2 Dec (cuts are marked in square brackets):

```
[scenario title and clock line omitted]
payroll month 2026-11 | pay run PR-2611 (existing draft) | People vs Payroll: REVIEW_REQUIRED
  flagged by the 8-check compare (reported in its output, does not block the write): Employee E MISSING_FROM_PEOPLE, Employee F REVIEW_REQUIRED

Employee    base    working LOP     paid    held
Employee A  19.5    19.5    0       19.5    no
Employee B  19.5    11      0       11      no
Employee C  19.5    19.5    1.5     18      yes
Employee D  19.5    19.5    0       19.5    no
Employee F  19.5    19.5    0       19.5    no
not written: Employee E (Office Z, not an allowed location)
[proration note and update bodies omitted]

--- verification (Code — Verify Payroll Paid Days) ---
VERIFIED: 5 employees checked

--- Cliq (Cliq — Early-Month Hold Alert) ---
posted after the pay-run branch finished:
🔒 PAYROLL HOLD — EARLY MONTH ABSENCE/UNPAID LEAVE 🔒

The following 1 employee(s) had unpaid leave or were absent between 01-Dec-2026 and 04-Dec-2026, so their SALARY MUST BE WITHHELD. This run still updates their pay run days normally; once it finishes, open the pay run and use Withhold Salary (the ... menu next to the employee) for:

- Employee C (EMP-003): 1 day(s)
```

Employee B joined on 16 Nov, so 11 working days out of the same 19.5 base days. Employee C was absent
1 day and took half a day of unpaid leave in November, so LOP is 1.5. Employee C is still written
with those November figures; the alert only asks a person to hold the payout. Employee F's bank
account differs between People and Payroll, so the 8-check compare reports REVIEW_REQUIRED. That
is only reported and does not block the write (Known limit 3). Employee E works at a location
outside the allow-list, so People's filter drops them and the compare lists them as
MISSING_FROM_PEOPLE.

`stale-echo` shows Payroll repeatedly returning old values for one employee: the workflow re-writes
after 2, 10 and 30 minutes, then stops the run. `midnight-ist` shows the one clock window that
matters (see [Known limit 16](#known-limits-documented-not-fixed-this-repo-mirrors-production)).

## How it works

- **Clocks.** The n8n server clock is UTC. The workflow's timezone setting is `Asia/Kolkata`, so the
  schedule fires at 14:00 IST, and every date the workflow sends to People and Payroll, the payroll
  month and the hold window are worked out in IST. The exception is three Code nodes that read the
  UTC server clock; see Known limit 16.
- **Day counts.** Base days come from the employee's People shift calendar for the whole payroll
  month: a normal day is 1, a holiday or weekend is 0, a half-day session is 0.5. Working days are
  People's expected working days, which must agree with the calendar. LOP is absent days plus unpaid
  leave. The run stops when the calendar is incomplete or disagrees with People.
- **What is written.** For each employee, only `base_days`, `working_days` and `lop_days` in the
  draft pay run. Earnings, deductions, benefits and taxes are sent as empty lists. If no draft
  exists for the payroll month, one is created.
- **Verification.** Each update call's response (its "echo": the base, working and LOP days
  Payroll says it saved) must match what was sent; a mismatch is re-written up to 3 times (after
  2, 10 and 30 min) before the run stops. Then Payroll's saved paid days must equal working − LOP
  for every employee, or the run stops.
- **Hold check.** Employees who passed the location and Active-status filter and were absent or on
  unpaid leave for at least half a day between the 1st of this month and the run date are flagged.
  The workflow does not withhold anything: it still writes their day counts and posts a Cliq
  message asking a person to apply Withhold Salary. Because of n8n's execution order (v1, topmost
  branch first), the alert branch runs only after the pay-run branch has ended: normally after the
  writes, verification and any verify retries, or straight away if that branch had no one to
  write. If that branch stops the run, no alert is sent.
- **Throttling and retries.** Zoho calls inside the per-employee loops are spaced 15 s apart.
  Every MCP call has its own retry chain: 3 retries 30 s apart for normal errors, and 30 s / 2 min / 30 min /
  1 h for rate-limit errors, then a Stop and Error.

Every node, wait, retry and stop is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Every payroll
rule, read from the code, is in [docs/PAYROLL-RULES.md](docs/PAYROLL-RULES.md).

## Production issues and fixes

The first live run (4 November 2026, October payroll), and the fixes in the days after it, led to
these changes. Each was made by 6 November. Two rows (1 and 8) concern the early-month hold check,
which was added in October, before that run. The numbers match the entries in
[docs/PRODUCTION-FIXES.md](docs/PRODUCTION-FIXES.md), which tells the full story of each one.

| # | Issue | Fix | Now |
|---|---|---|---|
| [1](docs/PRODUCTION-FIXES.md#1-a-held-salary-needs-a-person-not-an-api-call) | Held employees were left out of the update, but **Withhold Salary has no API**, so leaving them out didn't hold anything. | Write their days like everyone else, and ask a person to apply Withhold Salary. | Known limit 1. |
| [2](docs/PRODUCTION-FIXES.md#2-a-green-run-that-updated-nobody) | The run finished "green" but processed **zero Payroll employees**: the MCP response was wrapped one level deeper than the code expected. | The employee splitter unwraps the extra `data` level in the MCP response. | Every write is read back and verified. A run that writes no one still ends green (Known limit 18, `zero-employees` scenario). |
| [3](docs/PRODUCTION-FIXES.md#3-zohos-rate-limit) | With the parser fixed, the full update loop hit **Zoho's rate limit** (error code 43). | One employee at a time, with spacing between calls. | 15 s spacing inside the per-employee loops. |
| [4](docs/PRODUCTION-FIXES.md#4-retries-on-every-zoho-call) | No retry handling on Zoho calls: a single failed call could stop the run. | Retries on all 17 MCP calls, with a longer backoff when the error is a rate limit. | 3 tries 5 s apart, then 3 retries 30 s apart (or 30 s / 2 min / 30 min / 1 h for rate limits), then Stop and Error. |
| [5](docs/PRODUCTION-FIXES.md#5-schedule-and-clocks) | The run must fire at 14:00 IST, but the n8n server clock is UTC. | The run is scheduled for the 4th at 14:00 with the workflow timezone set to `Asia/Kolkata`. | Dates sent to Zoho are worked out in IST; three Code nodes still read the server clock (Known limit 16). |
| [6](docs/PRODUCTION-FIXES.md#6-the-chat-alert-stopped-the-payroll) | The **Cliq alert stopped the payroll**: the message was delivered, but reading Cliq's reply threw an error. | Error output on the alert node. | A failed Cliq call no longer stops the run at once; it goes to a refresh-token-and-resend loop with no counter. If the error comes after delivery, as on 4 November, the same alert is posted again about every 15 s (Known limit 11). |
| [7](docs/PRODUCTION-FIXES.md#7-a-saved-value-that-came-back-wrong) | A mid-month joiner was **saved with 9 working days when 10 were sent**, and the first retry design never re-sent it. | Read-back verification with timed re-writes, and a settle wait after creating a new draft. Root cause not proven. | Re-write after 2 / 10 / 30 min, then stop loudly; 300 s settle wait. |
| [8](docs/PRODUCTION-FIXES.md#8-the-hold-flagged-someone-outside-the-payroll) | The hold check **flagged someone outside the payroll**, because it read org-wide attendance. | Only employees in the filtered People snapshot are checked. | As described under Hold check above. |
| [9](docs/PRODUCTION-FIXES.md#9-base-days-and-half-day-holidays) | A **half-day holiday** made the base-day calculation throw. | Session 0 counts 0, sessions 1 and 2 count 0.5. | Unknown session values still stop the run. |

What these have in common: a run that "succeeds" without doing the work is the worst kind of
failure, so the workflow reads back what it wrote and stops loudly when the numbers disagree. Slow
is fine, partial is not.

## Known limits (documented, not fixed: this repo mirrors production)

Each limit is pinned by a test whose name starts with `known limit:` in `tests/`, and asserts what
the workflow does today. Causes and details are in
[docs/PAYROLL-RULES.md](docs/PAYROLL-RULES.md#known-limits).

| # | Limit | Test (`known limit: …`) |
|---|---|---|
| 1 | The hold is a flag, not a withhold. Held employees are written with full day counts; a person must apply Withhold Salary, and nothing checks that it was done. | `held employee is still written with full day counts` |
| 2 | The hold alert posts last, after the draft, the writes, verification and up to 42 min of verify retries, and not at all if that branch stops the run (it still posts if that branch writes no one). | `hold alert branch runs after the pay-run branch` |
| 3 | The 8-check People vs Payroll comparison does not block anything and is not posted; an employee whose bank account differs is still written. | `REVIEW_REQUIRED employee is still written` |
| 4 | A Payroll employee without an employee number never gets a pay-run row. | `Payroll employee without an employee number is not written` |
| 5 | An employee with no People attendance record is skipped without an error. | `employee with no attendance record is skipped silently` |
| 6 | Only `Active` employees are read, so someone who left during the payroll month is not written. | `employee who left in the payroll month is filtered out` |
| 7 | No pagination: list calls use fixed page sizes, and data beyond the first page is not read. | `list calls use fixed page sizes` |
| 8 | The org-wide People calls repeat once per employee, and some results are never read. | `org-wide People calls repeat once per employee` |
| 9 | A leave request spanning several days is cancelled once per day. | `one cancel call per leave date` |
| 10 | With no pending leave to cancel, one cancel call is still sent. | `no pending leave still sends one cancel call` |
| 11 | The People HTTP and Cliq error loops have no retry counter, so a lasting non-token error loops until the execution is stopped or hits an execution timeout (the export sets none). Each Cliq pass posts the message again, so an error raised after delivery (the 4 November failure) posts a duplicate alert about every 15 s. | `People and Cliq error loops have no retry counter` |
| 12 | The MCP retry count can restart if n8n's error item carries only `{error}`, so the chain can keep retrying and never reach Stop and Error. | `retry count restarts when the error item has only {error}` |
| 13 | A newly created draft for the wrong month stops the run and stays in Payroll. | `created draft for the wrong month stops the run` |
| 14 | No rollback: a stop during verification leaves every write already made. | `paid-days mismatch stops the run without undoing writes` |
| 15 | Verify retry passes re-write all mismatched employees in one batch, without the 15 s spacing. | `verify retry pass re-writes without per-employee spacing` |
| 16 | Three Code nodes use the server (UTC) clock. Only a manual run between 00:00 and 05:30 IST on the 1st is affected: those nodes then see the previous month, so employees who joined in the payroll month are not written and leave requested in the payroll month is not cancelled. The scheduled run never falls in that window. | `server-clock nodes see the previous month between 00:00 and 05:30 IST on the 1st` |
| 17 | Stop messages include employee names and day counts. | `stop messages include employee names` |
| 18 | `Prepare Attendance Date Range1`'s output is only a gate: if it outputs nothing, nothing is written and no error is raised. | `Prepare Attendance Date Range output is only a gate` |
| 19 | A Zoho call that fails once and then recovers through its retry chain hides the later runs of that node: Verify then reports correct writes as mismatches and can stop the run, and the Payroll snapshot leaves out employees read after the failure. | `a call that fails once and then recovers hides the later runs from Verify and the Payroll snapshot` |

## Repository layout

| Path | What |
|---|---|
| `workflows/payroll-run.json` | the sanitized workflow, importable into n8n |
| `src/` | every Code node, one file each: 13 workflow steps and the 17 `- Retry` nodes |
| `tests/` | harness, a small Luxon stand-in, and the tests (`node --test`) |
| `fixtures/` | SAMPLE People and Payroll responses for six fictional employees |
| `scripts/demo.mjs` | prints what the workflow would write and post for 7 scenarios |
| `docs/` | architecture, payroll rules, and production issues and fixes |

## What is a placeholder

The workflow was exported from production and cleaned. Company-specific values were replaced:

- `YOUR_ORG_ID`: the Payroll organisation id;
- `https://YOUR-ZOHO-MCP-ENDPOINT/mcp/YOUR_KEY/message`: all 17 MCP endpoints;
- `YOUR_CLIQ_ORG` and `YOUR_CHANNEL`: the Cliq company and channel;
- `YOUR_DATA_TABLE_ID`, `YOUR_TOKEN_TABLE`, `YOUR_PEOPLE_TOKEN_ROW_ID`, `YOUR_CLIQ_TOKEN_ROW_ID`: the
  token Data Table and its rows;
- `Office A`, `Remote (WFH)`, `Site B`: the allowed work locations;
- the leave cancellation reason, the workflow name and the worked example in the sticky note.

The full table is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#placeholders). Runtime data
(pinned data, static data) was removed. Employees, emails, ids and salaries in the fixtures are
fictional and labelled SAMPLE.

Node notes are kept as in production apart from placeholders and neutral wording in two wait-node
notes. A few no longer match the code; they are listed in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#node-notes-that-are-out-of-date). The typo "Peopel" in
some node names is kept so the names match.

## To run it in your own n8n

You would need:

- Zoho People and Zoho Payroll (India), with MCP servers that expose the People and Payroll tools the
  nodes call;
- an n8n Data Table holding a People OAuth token and a Cliq bot token, refreshed by a separate
  workflow (not included);
- a Zoho Cliq channel for the hold alert;
- the People REST host for your Zoho data centre in `Get Employee Details all1`;
- your own work locations in `Location and Status Filter for Employee`;
- the workflow timezone left at `Asia/Kolkata`, and an error workflow set in the workflow settings
  (the export has none), so you are told when a run stops;
- an execution timeout in the workflow settings (the export has none), so the People and Cliq error
  loops (Known limit 11) cannot run forever. Set it well above a normal run's length: the 15 s
  spacing per employee and the verify and rate-limit backoffs make runs long.

Then fill in every placeholder and test with a manual run on a draft you can discard.

**Personal data.** At runtime the execution data holds People and Payroll records (names, emails,
bank and statutory numbers, salaries). The Cliq alert posts employee names, employee numbers and
hold days to the channel, and stop messages include employee names and day counts. Choose the
channel, the error workflow and n8n's execution retention with that in mind.
