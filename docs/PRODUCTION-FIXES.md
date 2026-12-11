# Production issues and fixes

The workflow prepares the previous month's payroll on the 4th of each month. Its first live run, on
4 November 2026 (October payroll), and the fixes in the days after it led to the changes below.
They were made between 4 and 6 November. The hold check itself was added before that, in October.
The run on 4 December 2026 (November payroll) completed without issues.

Each entry gives what went wrong, the fix, and what the workflow does now. The "now" values are
read from the exported workflow in this repo. The n8n instance keeps execution data for only about
a week, so the incidents themselves are described from working notes, not from stored executions.

## 1. A held salary needs a person, not an API call

**Need.** Payroll runs early in the next month. Anyone absent or on unpaid leave from the 1st of the
current month up to the run date has their salary held and handled manually.

**First design.** The hold check (current-month attendance plus a Cliq alert) left held employees
out of the pay-run update.

**What was found.** Zoho Payroll's *Withhold Salary* is a UI action on one employee inside a draft
pay run. None of the Payroll MCP tools exposes it, and the update call accepts only days, earnings,
deductions, benefits and taxes. Leaving someone out of the update did not hold their salary. It just
left their days unwritten.

**Now.** Held employees get their day counts written like everyone else. The Cliq alert lists who
must be withheld, and a person applies Withhold Salary in Payroll. Nothing checks that this was done
(Known limit 1).

## 2. A green run that updated nobody

**What went wrong.** The first scheduled run finished "green" (n8n showed the execution as
successful) without an error but processed zero Payroll
employees. The MCP response wrapped the employee list one level deeper than the code expected, so
the splitter found nothing to loop over.

**Fix.** `Payroll Employee Splitter1` unwraps the MCP text (`{headers, status, data: {employees}}`)
with an MCP envelope extractor like the ones in the other Code nodes (`structuredContent.data`
first, then the parsed text).

**Lesson.** A successful execution is not proof of work. The verification step (entry 7) now reads
every written value back. A run that writes no one still ends without an error, though: there is
nothing to read back (Known limit 18, `zero-employees` scenario).

## 3. Zoho's rate limit

**What went wrong.** With the parser fixed, the update loop ran at full volume for the first time,
and Zoho Payroll answered with error code 43 and blocked further calls for a while.

**Fix.** Calls inside the per-employee loops are made one employee at a time, with spacing between
them. The aim was "all or none": a slow run is fine, a run that skips employees is not.

**Now.** Throttle and spacing waits of 15 s inside the loops (`Wait — Throttle …` and
`Wait — Space …` nodes).

## 4. Retries on every Zoho call

**Fix.** Each of the 17 MCP calls got two retry layers:

- node-level: 3 tries, 5 s apart;
- after that, its own retry chain (`<node> - Retry` → `<node> - Wait 30s` → back into the node).

A day later the chain learned to tell rate limits apart. If the error mentions 429, "rate limit",
"too many requests" or "quota exceeded", it backs off 30 s → 2 min → 30 min → 1 h. Other errors
retry 3 times, 30 s apart. Then the chain gives up with a Stop and Error that names the node and the
error. Detection is by message text only. The numeric code 43 from entry 3 is not checked, so a
code-43 error gets the long backoff only if its message contains one of those phrases.

**Now.** As above. Details in [ARCHITECTURE.md](ARCHITECTURE.md#2-the-17-retry-chains). Known
limits 12 and 19 describe two cases the chain does not handle well.

## 5. Schedule and clocks

**Fix.** The run is scheduled for the 4th of every month at 14:00, with the workflow timezone set
to `Asia/Kolkata`. The n8n server clock is UTC.

**Now.** Every date sent to People and Payroll is worked out in IST. Three Code nodes still read the
server clock; only a manual run between 00:00 and 05:30 IST on the 1st is affected (Known limit 16).

## 6. The chat alert stopped the payroll

**What went wrong.** The Cliq message was delivered, but reading Cliq's HTTP reply threw an error.
The node had no error handling, so the whole execution stopped.

**Fix.** The alert node got an error output (`continueErrorOutput`), so a failed chat call no
longer stops the execution at once. The error output does not skip the alert, though: it sends it
again.

**Now.** The error output goes to `Wait — Cliq Token Refresh (15s)`, re-reads the Cliq token and
sends again. That loop has no counter, so an error that keeps happening loops until the execution
is stopped or hits an instance-level timeout (the export sets none). If the error comes after the
message was delivered, as on 4 November, every pass posts the same alert to the channel again,
about every 15 s (Known limit 11).

## 7. A saved value that came back wrong

**What went wrong.** One employee who joined mid-month was saved with 9 working days when 10 had
been sent. The first retry design looped back into a loop that had already finished, so the update
was never actually re-sent.

**Fix.** A verification step compares each update's response (the days Payroll says it saved) with
what was sent. On a mismatch it waits and re-sends at 2, 10 and 30 minutes, and stops the run with a
clear error after that. Then Payroll's saved paid days are checked against working − LOP for every
employee. A settle wait was also added after creating a new draft pay run.

**Cause.** Not proven. It could have been Zoho's own People → Payroll sync overwriting a fresh pay
run, or Payroll calculating differently for a mid-month joiner. The fix does not depend on which.

**Now.** Re-writes after 120 / 600 / 1,800 s (42 min of backoff in total, plus the calls), and a 300 s settle wait after a new
draft is created. Known limit 15: re-writes go out in one batch, without the 15 s spacing.

## 8. The hold flagged someone outside the payroll

**What went wrong.** The location and status filter had already left one person out of the
payroll, but the hold check read org-wide attendance, so it still flagged them.

**Fix.** The hold check now only considers employees in the People snapshot, which means employees
who passed the location and Active-status filter.

## 9. Base days and half-day holidays

**What was needed.** A new draft pay run uses calendar days as base days (for example 31). The
workflow overwrites each employee's base days with their scheduled workdays from the People shift
calendar.

**What went wrong.** A holiday marked as a half-day session made the calculation throw an error.

**Fix.** In People, a holiday or weekend day carries a session: 0 when the whole day is off, 1 or 2
when only the first or second half is off. Session 0 counts 0; session 1 or 2 counts 0.5. Any other
session value still stops the run, so unexpected data is not guessed at. A holiday with no session
counts as a full holiday; a weekend day with no session stops the run (see the day-unit table in
[PAYROLL-RULES.md](PAYROLL-RULES.md#day-units)).

## What these have in common

- **Silent success was the most expensive failure.** Entries 2 and 7 both finished "green". That
  is why the workflow now reads back what it wrote and stops loudly when the numbers disagree.
- **Slow is fine, partial is not.** Throttling, spacing and long backoffs make a run take longer,
  but a person can approve a complete draft. A draft with missing employees is worse than no draft.
- **Know which actions have no API.** Withhold Salary can't be automated, so the workflow's job
  became telling a person exactly what to do.
