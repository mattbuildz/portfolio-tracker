// Checks for the pure half of app/static/financials.js. Run: node scripts/test_financials.js
"use strict";
const assert = require("assert");
const path = require("path");
const F = require(path.join(__dirname, "..", "app", "static", "financials.js"));

// Units: billions for a big company, millions for a small one.
assert.deepStrictEqual(F.finMoneyUnit([14.9e9, 35.4e9]), { div: 1e9, sym: "B" });
assert.deepStrictEqual(F.finMoneyUnit([54e6, 440e6, null]), { div: 1e6, sym: "M" });
assert.deepStrictEqual(F.finMoneyUnit([-0.41e9, -1.44e9]), { div: 1e6, sym: "M" });          // net cash of a small company
assert.deepStrictEqual(F.finMoneyUnit([1.14e9], 0.95e9), { div: 1e9, sym: "B" });            // share counts switch earlier

// Bar labels.
const B = { div: 1e9, sym: "B" };
assert.strictEqual(F.finFmt("revenue", 35.442e9, B), "35.4");
assert.strictEqual(F.finFmt("revenue", 106.531e9, B), "106.5");
assert.strictEqual(F.finFmt("revenue", 0.44e9, B), "0.44");
assert.strictEqual(F.finFmt("net_debt", -20.3e9, B), "\u221220.3");
assert.strictEqual(F.finFmt("eps", 3.22), "3.22");
assert.strictEqual(F.finFmt("eps", -0.4), "\u22120.40");
assert.strictEqual(F.finFmt("gross_margin", 67.6712), "67.7%");
assert.strictEqual(F.finFmt("shares", 4.883e9, B), "4.88");
assert.strictEqual(F.finFmt("revenue", null, B), "\u2013");
const M = { div: 1e6, sym: "M" };
assert.strictEqual(F.finFmt("net_debt", -409.8e6, M), "\u2212410");
assert.strictEqual(F.finFmt("revenue", 53.14e6, M), "53.1");
assert.strictEqual(F.finFmt("revenue", 1335e6, M), "1,335");

// Exact figures keep the digits the filing has.
assert.strictEqual(F.finRaw(106531e6, "USD"), "$106.531B");
assert.strictEqual(F.finRaw(71089e6, "USD"), "$71.089B");
assert.strictEqual(F.finRaw(9.31, "USD/shares"), "$9.31");
assert.strictEqual(F.finRaw(4883e6, "shares"), "4.883B");
assert.strictEqual(F.finRaw(250e6, "USD"), "$250M");

// Change against the year before.
const pts = [100, 110, 120, 130, 150].map(v => ({ v }));
assert.strictEqual(F.finChange(pts, 4, true), 50);
assert.strictEqual(F.finChange(pts, 1, false), 20);
assert.strictEqual(F.finChange(pts.slice(0, 3), 4, true), null);
assert.strictEqual(F.finChange([{ v: -50 }, { v: -25 }], 1, true), 50);      // a loss halved is up 50%

// Bars: positive up, negative down, a shared zero line, gaps left empty.
const G = { W: 400, H: 200, L: 0, R: 0, T: 20, B: 20 };
const g = F.finBars([10, -5, null, 0], G);
assert.strictEqual(g.bars.length, 4);
assert.ok(g.bars[0].y + g.bars[0].h <= g.zero + 1e-9 && g.bars[0].y < g.zero);     // sits on the zero line
assert.ok(g.bars[1].y >= g.zero - 1e-9 && g.bars[1].neg);                        // hangs from it
assert.strictEqual(g.bars[2].v, null);
assert.ok(Math.abs(g.bars[0].h / g.bars[1].h - 2) < 1e-6);                       // heights are proportional
assert.ok(g.bars[0].x >= 0 && g.bars[3].x + g.bars[3].w <= 400);                 // inside the frame
assert.ok(g.bars[0].labelY < g.bars[0].y && g.bars[1].labelY > g.bars[1].y + g.bars[1].h);
assert.strictEqual(F.finBars([0, 0], G).bars.length, 2);                         // all zero: no division by zero

// Lines break at gaps.
const L = F.finLines([[1, null, 3], [2, 2, 2]], G);
assert.ok(L.paths[0].split("M").length === 3 && !L.paths[0].includes("L"));
assert.ok(L.paths[1].startsWith("M") && (L.paths[1].match(/L/g) || []).length === 2);
assert.ok(L.y(3) < L.y(1));                                                       // higher value, higher on screen

// Which period is under the mouse.
assert.strictEqual(F.finSlot(10, { W: 400, L: 8, R: 8 }, 8), 0);
assert.strictEqual(F.finSlot(391, { W: 400, L: 8, R: 8 }, 8), 7);
assert.strictEqual(F.finSlot(2, { W: 400, L: 8, R: 8 }, 8), -1);

// Axis labels: all of them up to eight periods, every second one (ending on the newest) beyond.
assert.deepStrictEqual(F.finLabelIdx(4), [0, 1, 2, 3]);
assert.deepStrictEqual(F.finLabelIdx(12), [1, 3, 5, 7, 9, 11]);

// How a number was obtained.
const src = (role, tag, val) => ({ role, tag, val, form: role === "FY" ? "10-K" : "10-Q", filed: "2026-12-16", accn: "x" });
assert.strictEqual(
  F.finDerivation("revenue", { chip: "calculated", src: [src("FY", "R", 106531e6), src("9M", "R", 71089e6)] }),
  "Year $106.531B minus nine months $71.089B");
assert.strictEqual(
  F.finDerivation("revenue", { chip: "calculated", src: [src("6M", "R", 330), src("3M", "R", 160)] }),
  "Six months $330 minus three months $160");
assert.strictEqual(
  F.finDerivation("revenue", { chip: "sec", src: [{ ...src("3M", "R", 1), form: "10-Q", filed: "2026-09-10" }] }),
  "Reported in the 10-Q filed 2026-09-10");
assert.strictEqual(
  F.finDerivation("net_debt", { chip: "calculated", src: [src("balance sheet", "LongTermDebt", 57e9), src("balance sheet", "CashAndCashEquivalentsAtCarryingValue", 28e9)] }),
  "Debt $57B minus cash and short-term investments $28B");

// The sources table: one row per filed fact, shared facts merged across metrics, newest first.
const rev = { chip: "sec", src: [{ role: "3M", tag: "Rev", start: "2026-01-01", end: "2026-03-31", val: 10, form: "10-Q", filed: "2026-05-01", accn: "A-1" }] };
const gm = { chip: "calculated", src: [rev.src[0], { role: "3M", tag: "GrossProfit", start: "2026-01-01", end: "2026-03-31", val: 6, form: "10-Q", filed: "2026-05-01", accn: "A-1" }] };
const block = { periods: [{ end: "2025-12-31", label: "Q4 25" }, { end: "2026-03-31", label: "Q1 26" }],
  series: { revenue: [null, rev], gross_margin: [null, gm] } };
const rows = F.finSourceRows(block);
assert.strictEqual(rows.length, 2);
assert.deepStrictEqual(rows.find(r => r.tag === "Rev").used, ["revenue", "gross_margin"]);
assert.deepStrictEqual(rows.find(r => r.tag === "GrossProfit").used, ["gross_margin"]);
assert.ok(rows.every(r => r.period === "Q1 26"));

console.log("test_financials: ok");
