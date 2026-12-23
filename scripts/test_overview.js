// Checks for the pure part of app/static/overview.js. Run: node scripts/test_overview.js
"use strict";
const assert = require("assert");
const path = require("path");
const { twrYearly } = require(path.join(__dirname, "..", "app", "static", "overview.js"));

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
console.log("ok");
