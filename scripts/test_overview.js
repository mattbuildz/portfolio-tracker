// Checks for the pure part of app/static/overview.js. Run: node scripts/test_overview.js
"use strict";
const assert = require("assert");
const path = require("path");
const { twrYearly, profitParts, monthTicks } = require(path.join(__dirname, "..", "app", "static", "overview.js"));

// A year of +10% is 10% a year; two years of +21% are too.
assert(Math.abs(twrYearly({ dates: ["2025-01-01", "2026-01-01"], portfolio: [0, 10] }, null).pct - 10) < 1e-9);
const two = { dates: ["2025-01-01", "2026-01-01", "2027-01-01"], portfolio: [0, 50, 21] };
assert(Math.abs(twrYearly(two, null).pct - 10) < 1e-9);

// The whole line keeps the first day's own return; it is not the zero point.
assert(Math.abs(twrYearly({ dates: ["2025-01-01", "2026-01-01"], portfolio: [4, 10] }, null).pct - 10) < 1e-9);

// A window starts from the last close on or before its first day: 1.21 / 1.5.
const last = twrYearly(two, "2026-01-03");
assert.strictEqual(last.since, "2026-01-01");
assert(Math.abs(last.pct - (1.21 / 1.5 - 1) * 100) < 1e-9);

// Under 30 days, after a total loss, or with nothing to read there is no rate.
assert.strictEqual(twrYearly({ dates: ["2026-01-01", "2026-01-20"], portfolio: [0, 5] }, null).pct, null);
assert.strictEqual(twrYearly({ dates: ["2025-01-01", "2026-01-01"], portfolio: [-100, -100] }, "2025-01-01").pct, null);
assert.strictEqual(twrYearly({ dates: [], portfolio: [] }, null).pct, null);

// Overall profit taken apart adds up to the total; what is left out of the total is left out of the parts.
const rows = [{ t: "AAA", pl: 100 }, { t: "BBB", pl: -40 }, { t: "CCC", pl: null }, { t: "BOND", pl: 7 }];
const ledger = [
  { kind: "buy", ticker: "AAA", price: 10 }, { kind: "sell", ticker: "BBB", realised: 25 }, { kind: "sell", ticker: "BBB", realised: 5 },
  { kind: "sell", ticker: "CCC", realised: 99 }, { kind: "income", ticker: "AAA", amount: 3 }, { kind: "income", ticker: "", amount: 2 },
];
const parts = profitParts(rows, ledger, new Set(["CCC", "BOND"]), 95);
assert.deepStrictEqual(parts.map(p => [p.t, p.kind, p.v]),
  [["BBB", "realised", 30], ["AAA", "income", 3], ["AAA", "unrealised", 100], ["BBB", "unrealised", -40], ["", "other", 2]]);
assert.strictEqual(parts.reduce((a, p) => a + p.v, 0), 95);
assert.deepStrictEqual(profitParts([], [], new Set(), 0), []);

// Month labels: every start while they fit, then every second, third…; January is the year.
const days = (from, n) => Array.from({ length: n }, (_, i) => new Date(Date.parse(from) + i * 864e5).toISOString().slice(0, 10));
assert.deepStrictEqual(monthTicks(days("2025-11-20", 90), 0, 12).map(t => t[1]), ["Dec", "2026", "Feb"]);
assert.deepStrictEqual(monthTicks(days("2025-11-20", 90), 20, 12).map(t => t[1]), ["2026", "Feb"]);
const long = monthTicks(days("2020-01-15", 5 * 365), 0, 12).map(t => t[1]);
assert(long.length <= 12 && long.includes("2021") && long.includes("Jul"));
assert(monthTicks(days("2000-01-15", 20 * 365), 0, 12).length <= 12);
assert.deepStrictEqual(monthTicks(["2026-05-04"], 0, 12), [[0, "4 May"]]);
assert(monthTicks(days("2026-05-04", 20), 0, 12).length <= 5);
console.log("ok");
