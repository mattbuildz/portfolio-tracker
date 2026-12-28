// Checks for the pure half of app/static/watchlist.js. Run: node scripts/test_watchlist.js
"use strict";
const assert = require("assert");
const path = require("path");
const { watchDate, watchSameDay, watchWhen, watchGroups, watchEmptyText } = require(path.join(__dirname, "..", "app", "static", "watchlist.js"));

const today = "2026-12-27", on = (v) => watchDate(v, today);

// A profile may write a date either way round; both are the same day.
assert.deepStrictEqual(on("2027-02-04"), { iso: "2027-02-04", days: 39 });
assert.deepStrictEqual(on("4.2.2027"), on("2027-02-04"));
assert.deepStrictEqual(on(" 04. 02. 2027 "), on("2027-02-04"));
assert.strictEqual(on("9.12.2026").days, -18);
assert.strictEqual(on("2026-12-27").days, 0);
// Across the March clock change a day is still a day.
assert.strictEqual(watchDate("2027-04-01", "2027-03-20").days, 12);
// Words stay as written, and so does a day that does not exist. Nothing is nothing.
assert.deepStrictEqual(on("early February 2027"), { text: "early February 2027" });
assert.deepStrictEqual(on("31.2.2027"), { text: "31.2.2027" });
assert.deepStrictEqual(on("2027-13-01"), { text: "2027-13-01" });
assert.deepStrictEqual(on(2027), { text: "2027" });
for (const none of [null, undefined, "", "  "]) assert.strictEqual(on(none), null);

// One day said once; two texts that match are not a day.
assert.strictEqual(watchSameDay(on("2027-02-04"), on("4.2.2027")), true);
assert.strictEqual(watchSameDay(on("2027-02-04"), on("2027-02-05")), false);
assert.strictEqual(watchSameDay(on("soon"), on("soon")), false);
assert.strictEqual(watchSameDay(null, null), false);
assert.deepStrictEqual([-1, 0, 1, 12].map(watchWhen), ["1 day ago", "today", "in 1 day", "in 12 days"]);

// Groups by the date, in time order; words and no date are two groups, last.
const row = (t, review, more) => ({ t, review: on(review), results: null, last: null, status: null, ...more });
const rows = [row("NONE"), row("WORDS", "early February 2027"), row("LATER", "2027-01-27"), row("MONTH", "26.1.2027"),
  row("MONTH2", "2027-01-04"), row("WEEK", "2027-01-03"), row("TODAY", "2026-12-27"), row("OVER", "2026-12-26")];
const shape = (g) => g.map(x => x.key + ":" + x.rows.map(r => r.t).join(","));
assert.deepStrictEqual(shape(watchGroups(rows, "review")),
  ["over:OVER", "week:WEEK,TODAY", "month:MONTH,MONTH2", "later:LATER", "words:WORDS", "none:NONE"]);
// Turned round with the sort, the ones without a date stay at the bottom.
assert.deepStrictEqual(shape(watchGroups(rows, "review", true)).map(x => x.split(":")[0]), ["later", "month", "week", "over", "words", "none"]);
assert.deepStrictEqual(shape(watchGroups(rows, "review")).length, 6);    // and the reversal left no trace
// The results date is a different field: here nobody has one.
assert.deepStrictEqual(shape(watchGroups(rows, "results")).map(x => x.split(":")[0]), ["none"]);
assert.deepStrictEqual(shape(watchGroups([row("A", null, { status: "broken" }), row("B", null, { status: "confirmed" }), row("C", null, { status: "paused" }), row("D")], "thesis")),
  ["confirmed:B", "broken:A", "other:C", "none:D"]);
assert.deepStrictEqual(shape(watchGroups([row("A", null, { last: on("2026-12-13") }), row("B", null, { last: on("2026-12-12") }), row("C", null, { last: on("2026-11-26") }), row("D")], "age")),
  ["new:A", "month:B", "old:C", "none:D"]);
assert.deepStrictEqual(shape(watchGroups(rows.slice(0, 2), "all")), ["all:NONE,WORDS"]);
assert.deepStrictEqual(watchGroups([], "all"), []);

// Held and set aside are different reasons for an empty list.
assert.match(watchEmptyText(0, 0), /No researched companies/);
assert.match(watchEmptyText(5, 0), /You hold every company/);
assert.match(watchEmptyText(5, 2), /set aside/);

console.log("ok");
