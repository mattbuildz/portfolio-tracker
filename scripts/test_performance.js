// Checks for the pure part of app/static/performance.js. Run: node scripts/test_performance.js
"use strict";
const assert = require("assert");
const path = require("path");
const { moneyGrowth, samePayments } = require(path.join(__dirname, "..", "app", "static", "performance.js"));
const near = (a, b, tol = 1e-6) => assert(Math.abs(a - b) < tol, `${a} is not ${b}`);

// One payment: the money-weighted return is the plain one.
near(moneyGrowth([[0, 100]], 365, 110), 1.1);
// 1000 grows 20% in half the time, 10 000 joins, everything falls 10%: 10 080.
const g = moneyGrowth([[0, 1000], [100, 10000]], 200, 10080);
near(1000 * g + 10000 * g ** 0.5, 10080, 1e-3);
assert(g < 1);
// No rate explains money that appeared from nothing.
assert.strictEqual(moneyGrowth([[0, -100]], 365, 50), null);

// A portfolio that is the index, with a second buy, a sale and a dividend taken
// out: identical payments must give an identical line and an identical value.
const dates = ["2025-01-01", "2025-04-01", "2025-07-01", "2026-01-01"];
const level = [1, 1.2, 0.9, 1.3], paid = [100, 600, -90, -13];
let units = 0, sum = 0;
const value = level.map((l, i) => (units += paid[i] / l) * l);
const invested = paid.map(p => (sum += p));
const d = { dates, value, invested, portfolio: [], benchmarks: { IDX: level.map(l => (l - 1) * 100) } };
const r = samePayments(d);
r.portfolio.forEach((v, i) => near(v, r.benchmarks.IDX[i]));
near(r.worth.IDX, value[3]);
near(r.rates.portfolio, r.portfolio[3]);       // exactly a year: the same number

// An index that fell while you sold at a profit runs out of money and stops.
const out = samePayments({ dates, value: [100, 300, 100, 100], invested: [100, 100, -100, -100],
                           portfolio: [], benchmarks: { IDX: [0, -50, -50, -50] } });
assert.deepStrictEqual(out.benchmarks.IDX.slice(2), [null, null]);
assert.strictEqual(out.worth.IDX, null);
console.log("ok");
