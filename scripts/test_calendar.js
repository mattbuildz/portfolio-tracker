// Checks for the pure half of app/static/calendar.js. Run: node scripts/test_calendar.js
"use strict";
const assert = require("assert");
const path = require("path");
const { calendarRows, calendarRange, calendarShift, calendarWeeks } = require(path.join(__dirname, "..", "app", "static", "calendar.js"));

const companies = [
  { ticker: "LATE", earnings: { next: "2027-02-04", confirmed: false } },
  { ticker: "SOON", earnings: { next: "2026-12-10", confirmed: true } },
  { ticker: "PAST", earnings: { next: "2026-11-17" } },
  { ticker: "NONE", earnings: null },
  { ticker: "BAD", earnings: { next: "early February" } },
  { ticker: "SETASIDE", hidden: true, earnings: { next: "2026-12-01" } },
];
const { rows, undated } = calendarRows(companies, "2026-11-21");

// Sorted by date; set-aside companies left out, as on the watchlist.
assert.deepStrictEqual(rows.map(r => r.ticker), ["PAST", "SOON", "LATE"]);
// Whole days from today, negative once the date has gone (the profile is stale).
assert.deepStrictEqual(rows.map(r => r.days), [-4, 19, 75]);
// No date, or a date that is not YYYY-MM-DD, is counted, not shown.
assert.deepStrictEqual(undated.map(c => c.ticker), ["NONE", "BAD"]);
// A day the calendar does not have is no date either.
assert.deepStrictEqual(calendarRows([{ ticker: "X", earnings: { next: "2027-02-31" } }], "2026-11-21").undated.length, 1);
// Across the March clock change a day is still a day.
assert.strictEqual(calendarRows([{ ticker: "X", earnings: { next: "2027-04-01" } }], "2027-03-20").rows[0].days, 12);


// Week: Monday to Sunday around the day, whatever day of it that is.
assert.deepStrictEqual(calendarRange("week", "2026-12-01").days,
  ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
assert.strictEqual(calendarRange("week", "2026-12-06").days[0], "2026-11-30");
assert.deepStrictEqual(calendarRange("day", "2026-12-01").days, ["2026-12-01"]);
// Month: whole weeks, with the neighbouring months' edges (Dec 2026 starts on a Tuesday, ends on a Thursday).
const dec = calendarRange("month", "2026-12-15").days;
assert.deepStrictEqual([dec.length, dec[0], dec[dec.length - 1]], [35, "2026-11-30", "2027-01-03"]);
assert.strictEqual(calendarRange("month", "2027-02-10").days.length, 28);   // Feb 2027 starts on a Monday: exactly 4 weeks
// Across the clock change a day is still a day.
assert.strictEqual(calendarRange("week", "2027-03-28").days.length, 7);

// Previous / Next: a day, a week, a month. A month step lands on the 1st, or today in the current month.
assert.strictEqual(calendarShift("day", "2026-12-31", 1, "2026-12-01"), "2027-01-01");
assert.strictEqual(calendarShift("week", "2026-12-01", -1, "2026-12-01"), "2026-11-24");
assert.strictEqual(calendarShift("month", "2026-01-31", 1, "2026-12-01"), "2026-02-01");   // no 31 Jan -> 3 Mar overflow
assert.strictEqual(calendarShift("month", "2026-11-01", 1, "2026-12-09"), "2026-12-09");
assert.strictEqual(calendarShift("month", "2026-01-15", -1, "2026-12-01"), "2025-12-01");

// Weeks as columns: every week from the first report to the last, this week always among them.
const on = (...dates) => calendarRows(dates.map((next, i) => ({ ticker: "T" + i, earnings: { next } })), "2026-12-02").rows;
const weeks = calendarWeeks(on("2026-12-16", "2026-12-18"), "2026-12-02");
assert.deepStrictEqual(weeks.map(w => [w.week, w.now, w.list.length]), [["2026-11-30", true, 0], ["2026-12-07", false, 0], ["2026-12-14", false, 2]]);
assert.strictEqual(calendarWeeks(on("2026-11-02"), "2026-12-02").length, 5);   // all passed: it still reaches today
// A long season folds runs of empty weeks and loses none of them.
const long = calendarWeeks(on("2026-12-03", "2027-09-01"), "2026-12-02");
assert.deepStrictEqual(long.map(w => w.skip || w.list.length), [1, 38, 1]);
assert.deepStrictEqual(calendarWeeks([], "2026-12-02").map(w => w.now), [true]);

console.log("ok");
