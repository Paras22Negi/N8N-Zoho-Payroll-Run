// Base days and the half-day rule, run through the workflow's real People snapshot node
// (src/code-build-people-snapshot.js) on the SAMPLE month, November 2026:
// 30 days, 9 weekend days, 21 weekdays; Mon 9 Nov is a full holiday, Fri 13 Nov a half-day holiday.
// Run: node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPeopleSnapshot, sampleMonth, calOf, shiftsOf, novOf } from './harness.mjs';

test('the November sample gives 19.5 base days (21 weekdays - 1 full holiday - 1/2 half-day holiday)', async () => {
  const { snapshot } = await buildPeopleSnapshot();
  for (const k of ['A', 'C', 'D', 'F']) {
    const cal = calOf(snapshot, k);
    assert.equal(cal.fullMonthWorkingDays, 19.5, `Employee ${k}`);
    assert.equal(cal.calendarEligibleWorkingDays, 19.5);
    assert.equal(cal.fullMonthCalendarComplete, true);
    assert.equal(cal.payMonth, '2026-11');
  }
});

test('holiday session 1 and session 2 each count as half a day; session 0 is a whole day off', async () => {
  for (const [session, base] of [[1, 19.5], [2, 19.5], [0, 19]]) {
    const fx = sampleMonth();
    shiftsOf(fx, 'A')['2026-11-13'].holidaySession = session;
    novOf(fx, 'A').expectedWorkingDays = base; // People agrees with the calendar
    const { snapshot } = await buildPeopleSnapshot(fx);
    assert.equal(calOf(snapshot, 'A').fullMonthWorkingDays, base, `session ${session}`);
  }
});

test('a half-day weekend (Saturday, weekendSession 1) counts as half a working day', async () => {
  const fx = sampleMonth();
  shiftsOf(fx, 'A')['2026-11-07'].weekendSession = 1; // Saturday 7 Nov, first half off
  novOf(fx, 'A').expectedWorkingDays = 20;
  const { snapshot } = await buildPeopleSnapshot(fx);
  assert.equal(calOf(snapshot, 'A').fullMonthWorkingDays, 20); // 19.5 + 0.5
});

test('an unknown holiday or weekend session stops the run', async () => {
  const fx = sampleMonth();
  shiftsOf(fx, 'A')['2026-11-13'].holidaySession = 3;
  await assert.rejects(buildPeopleSnapshot(fx), /Unknown holiday session: Employee A 2026-11-13/);

  const fx2 = sampleMonth();
  shiftsOf(fx2, 'A')['2026-11-07'].weekendSession = 5;
  await assert.rejects(buildPeopleSnapshot(fx2), /Unknown weekend session: Employee A 2026-11-07/);
});

test('a mid-month joiner keeps the full-month base (19.5) and gets 11 working days from 16 Nov', async () => {
  const { snapshot } = await buildPeopleSnapshot();
  const b = calOf(snapshot, 'B');
  assert.equal(b.fullMonthWorkingDays, 19.5);
  assert.equal(b.eligibleWorkingDays, 11);
  assert.equal(b.calendarEligibleWorkingDays, 11);
  assert.equal(b.eligibleFrom, '2026-11-16');
  assert.equal(b.eligibleTo, '2026-11-30');
});

test('a missing date in the shift calendar stops the run, unless People expects 0 working days', async () => {
  const fx = sampleMonth();
  delete shiftsOf(fx, 'A')['2026-11-20'];
  await assert.rejects(buildPeopleSnapshot(fx), /Incomplete full-month shift calendar: Employee A missing 2026-11-20/);

  novOf(fx, 'A').expectedWorkingDays = 0;
  const { snapshot } = await buildPeopleSnapshot(fx);
  const a = calOf(snapshot, 'A');
  assert.equal(a.fullMonthWorkingDays, null);
  assert.equal(a.fullMonthCalendarComplete, false);
});

test("People's expected working days disagreeing with the calendar by half a day stops the run", async () => {
  const fx = sampleMonth();
  novOf(fx, 'A').expectedWorkingDays = 19;
  await assert.rejects(buildPeopleSnapshot(fx), /Eligible shift days disagree with People attendance: Employee A, calendar=19.5, People=19/);
});
