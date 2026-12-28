"use strict";
/* Checks for the Holdings tab: the profit of each day against positions.py, and
   shapes that never cross while one form turns into another. Run: node scripts/test_holdings.js */
const assert = require("assert"), path = require("path");
const { execFileSync } = require("child_process");
const H = require("../app/static/holdings.js");
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, a + " is not " + b);

/* A ledger with everything that moves an average: a second buy, a sale at the
   average, a sale of one named lot, a split, a sell-out and a new start. The
   profit worked out here from the daily picture must be the one positions.py folds. */
const python = `
import json, sys
sys.path.insert(0, sys.argv[1])
import history, positions
tx = lambda day, kind, t, **f: {"id": day + kind + t, "date": day, "kind": kind, "ticker": t, "fee": 1.0, **f}
ledger = [
    tx("2026-01-02", "buy", "AAA", shares=10, price=100.0), tx("2026-01-05", "buy", "AAA", shares=5, price=130.0),
    tx("2026-01-06", "sell", "AAA", shares=4, price=150.0), tx("2026-01-07", "split", "AAA", ratio=4),
    tx("2026-01-08", "sell", "AAA", shares=8, price=40.0, basis=25.0),
    tx("2026-01-05", "buy", "BBB", shares=3, price=50.0), tx("2026-01-06", "sell", "BBB", shares=3, price=55.0), tx("2026-01-08", "buy", "BBB", shares=2, price=60.0),
]
bars = {"AAA": {"2026-01-02": 25.0, "2026-01-05": 32.0, "2026-01-06": 37.0, "2026-01-07": 38.0, "2026-01-08": 41.0},
        "BBB": {"2026-01-02": 49.0, "2026-01-05": 51.0, "2026-01-06": 54.0, "2026-01-07": 57.0, "2026-01-08": 58.0}}
out = history.series(ledger, bars, {})
raw = {"AAA": {"2026-01-02": 4, "2026-01-05": 4, "2026-01-06": 4}}      # the source's closes are in today's shares, a fold on an early day is not
out["fold"] = [{t: p["shares"] * bars[t][d] * raw.get(t, {}).get(d, 1) - p["cost"] for t, p in positions.fold([x for x in ledger if x["date"] <= d])[0].items()} for d in out["dates"]]
print(json.dumps(out))`;
const d = JSON.parse(execFileSync(process.platform === "win32" ? "python" : "python3", ["-B", "-c", python, path.join(__dirname, "..", "app")], { encoding: "utf8" }));
const n = d.dates.length, { each, all } = H.profitByDay((t) => d.holdings[t], ["AAA", "BBB"], n);
assert.strictEqual(n, 5);
d.fold.forEach((fold, i) => {
  for (const t of ["AAA", "BBB"]) if (t in fold) near(each[t][i], fold[t], .01); else assert.strictEqual(each[t][i], null, t + " was not held on " + d.dates[i]);
  near(all[i], Object.values(fold).reduce((a, b) => a + b, 0), .01);
});

/* Now is what the rest of the app shows; the last close says the same when the price is the same. */
const rows = ["AAA", "BBB"].map(t => {
  const h = d.holdings[t], s = h.shares[n - 1], c = h.avg[n - 1], price = h.close[n - 1], v = s * price;
  return { t, s, c, price, v, paid: s * c, basis: s * c, pl: v - s * c, target: 50, w: 50, d: 0, parked: false };
});
const now = H.bookOn(rows, null, null), last = H.bookOn(rows, (t) => d.holdings[t], n - 1);
for (const r of rows) { near(now.get(r.t).pl, last.get(r.t).pl); near(now.get(r.t).p, last.get(r.t).p); }
near(last.get("AAA").w + last.get("BBB").w, 100);
near(last.get("AAA").d, last.get("AAA").w - 50);

/* A day without shares, a day before the first price, a company or a bond without history. */
assert.strictEqual(H.bookOn(rows, (t) => d.holdings[t], 3).get("BBB").on, false);
near(H.bookOn(rows, (t) => d.holdings[t], 3).get("AAA").w, 100);
assert.strictEqual(H.closeOf({ shares: [1], close: [null], avg: [5] }, 0).on, false);
const bond = { t: "TOS", v: 100, paid: 90, basis: 95, pl: 5, parked: true, w: null, d: null, target: 0 };
const mixed = H.bookOn([...rows, bond], (t) => d.holdings[t] || null, n - 1);
assert.ok(!mixed.get("TOS").on && mixed.get("TOS").unknown);
near(mixed.get("AAA").w, last.get("AAA").w);
assert.deepStrictEqual(H.profitByDay(null, [], 2), { each: {}, all: [null, null] });

/* Labels keep their order, their distance and the frame. */
for (const [wanted, gap, top, low] of [[[50, 51, 52], 14, 8, 300], [[290, 291, 292, 10], 20, 8, 300], [Array(15).fill(150), 19, 8, 300], [[5], 14, 8, 300]]) {
  const y = H.spread(wanted, gap, top, low), order = wanted.map((_, k) => k).sort((a, b) => wanted[a] - wanted[b]);
  y.forEach(v => assert.ok(v >= top - 1e-9 && v <= low + 1e-9, String(y)));
  order.slice(1).forEach((k, j) => assert.ok(y[k] - y[order[j]] >= gap - 1e-9, String(y)));
}

/* Turning one form into another: at no moment do two shapes overlap or leave the stage. */
const forms = ["map", "bars", "prices"];
for (const sizes of [[5], [30, 60, 10], [3, 40, 20, 12, 9, 7, 5, 2, 1, .5, .3, .2, 8, 4], [1, 1, 1, 1, 1, 1, 1]]) for (const W of [330, 700, 974]) for (const from of forms) for (const to of forms) {
  if (from === to) continue;
  const lay = (f) => { const l = H.formBoxes(f, sizes, W); return { H: [l.H], x: l.box.map(b => [b.x, b.w]), y: l.box.map(b => [b.y, b.h]) }; };
  const a = lay(from), b = lay(to), rows = from !== "bars" && to !== "bars" ? lay("bars") : null;
  for (let step = 0; step <= 60; step++) {
    const at = H.formAt(from, to, step / 60), tall = H.blendVia(a.H, rows && rows.H, b.H, at)[0];
    const box = sizes.map((_, k) => { const [x, w] = H.blend(a.x[k], b.x[k], at.x), [y, h] = H.blendVia(a.y[k], rows && rows.y[k], b.y[k], at); return { x, y, w, h }; });
    box.forEach((p, i) => {
      assert.ok(p.x >= -1e-6 && p.x + p.w <= W + 1e-6 && p.y + p.h <= tall + 1e-6, `${from} to ${to}, step ${step}: outside`);
      box.slice(i + 1).forEach(q => assert.ok(Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x) < 1e-6 || Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y) < 1e-6, `${from} to ${to}, step ${step}: overlap`));
    });
    if (step === 60) assert.ok(box.every((p, k) => p.x === b.x[k][0] && p.h === b.y[k][1]), "it ends exactly in place");
  }
}
console.log("ok");
