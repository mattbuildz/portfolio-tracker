// Checks for the pure part of app/static/performance.js. Run: node scripts/test_performance.js
"use strict";
const assert = require("assert");
const path = require("path");
const { moneyGrowth, samePayments, fitLine, riskAgainst, betaToday, threeWays, paidLines, aheadOfRisk } = require(path.join(__dirname, "..", "app", "static", "performance.js"));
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

// A line worked out by hand: beta 15.5 / 22, and no alpha when both average zero.
const fit = fitLine([[2, 1.5], [-1, -0.5], [3, 2], [-2, -1.8], [-2, -1.2]]);
near(fit.beta, 15.5 / 22);
near(fit.alpha, 0);
near(fit.error, Math.sqrt((11.18 - 15.5 ** 2 / 22) / 3 / 5));
assert.strictEqual(fitLine([[1, 1], [1, 2], [1, 3]]), null);      // an index that never moved

// A portfolio built as 1.5 times the index's excess return, plus a fixed extra a day.
const made = (n, extra, held = () => 1) => {
  const days = [...Array(n)].map((_, i) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10));
  const f = 1.04 ** (1 / 365) - 1, idx = [0], own = [0];
  for (let i = 1; i < n; i++) {
    const x = 0.02 * Math.sin(i * 1.7) + 0.001;
    idx.push(((1 + idx[i - 1] / 100) * (1 + x) - 1) * 100);
    own.push(((1 + own[i - 1] / 100) * (1 + f + 1.5 * (x - f) + extra) - 1) * 100);
  }
  return { dates: days, value: days.map((_, i) => held(i)), portfolio: own, benchmarks: { IDX: idx } };
};
let k = riskAgainst(made(100, 0), "IDX");
assert.strictEqual(k.n, 99);
near(k.beta, 1.5);
near(k.alpha, 0);
k.mix.forEach((v, i) => near(v, made(100, 0).portfolio[i]));      // no alpha: the same-risk line is the portfolio
near(riskAgainst(made(100, 0.0002), "IDX").alpha, 0.0002 * 252 * 100);
// Days that began with nothing held are not evidence, and too few days are not either.
assert.strictEqual(riskAgainst(made(100, 0, (i) => i < 20 ? 0 : 1), "IDX").n, 79);
assert.deepStrictEqual(riskAgainst(made(40, 0), "IDX"), { n: 39, beta: null });
assert.strictEqual(riskAgainst(made(100, 0), "SMH"), null);

// Beta today: the companies' betas averaged by what each is worth now. One without a beta is left out and named.
const hold = { dates: ["a", "b"], betas: { IDX: { A: { beta: 0.5, days: 500 }, B: { beta: 1.5, days: 90 }, NEW: { beta: null, days: 4 } } },
  holdings: { A: { close: [1, 10], shares: [9, 10] }, B: { close: [1, 100], shares: [0, 3] }, NEW: { close: [null, 50], shares: [0, 1] } } };
const now = betaToday(hold, "IDX");
near(now.beta, 0.25 * 0.5 + 0.75 * 1.5);
assert.deepStrictEqual(now.rows.map(x => x.ticker), ["B", "A"]);     // heaviest first
near(now.rows[0].adds, 1.125);
assert.deepStrictEqual(now.missing, ["NEW"]);
assert.strictEqual(betaToday({ ...hold, betas: undefined }, "IDX"), null);

// 1000 grows by half, 8500 joins, all of it falls 10%: up by the picks, down by the money.
const story = { dates: ["2025-01-01", "2025-07-02", "2025-12-31"], value: [1000, 10000, 9000], invested: [1000, 9500, 9500],
                portfolio: [0, 50, 35], benchmarks: { IDX: [0, 40, 12] } };
const w = threeWays(story, samePayments(story));
near(w.portfolio.paid, -500 / 9500 * 100);
assert.strictEqual(w.portfolio.twr, 35);
near(w.portfolio.xirr, -9.34, 0.1);
near(w.IDX.paid, (7920 - 9500) / 9500 * 100);
// Money a sale took out does not shrink what was paid in.
near(threeWays({ ...story, value: [1000, 10000, 500], invested: [1000, 9500, 1500] }, { worth: { portfolio: 500 }, rates: {} }).portfolio.paid, -1000 / 9500 * 100);

// The same figure day by day ends where the table does, and a sale does not move it.
const p = paidLines(story, samePayments(story).held);
near(p.portfolio[1], 500 / 9500 * 100);
near(p.portfolio[2], w.portfolio.paid);
near(p.benchmarks.IDX[2], w.IDX.paid);
near(paidLines({ invested: [100, 40] }, { portfolio: [120, 60] }).portfolio[1], 20);

// Ahead of the risk: flat at zero without alpha, rising with it, nothing without enough days.
aheadOfRisk(made(100, 0), "IDX").forEach(v => near(v, 0));
const up = aheadOfRisk(made(100, 0.0002), "IDX");
assert(up[99] > 1.9 && up[99] < 2.1, up[99]);
assert.strictEqual(aheadOfRisk(made(40, 0), "IDX"), null);

// "How it's counted": every formula, worked out again from the numbers it shows, gives the result beside it.
const { perfSteps } = require(path.join(__dirname, "..", "app", "static", "performance-how.js"));
const work = (s) => Function(`return ${s.replace(/<sup>(.*?)<\/sup>/g, "**($1)").replace(/[$,]/g, "").replace(/−/g, "-").replace(/×/g, "*").replace(/÷/g, "/")
  .replace(/²/g, "**2").replace(/√/g, "Math.sqrt").replace(/([\d.]+)%/g, "($1/100)")}`)();
const said = (s) => { const v = parseFloat(s.replace(/[$,]/g, "").replace("−", "-")); return s.includes("%") ? v / 100 : v; };
const full = made(100, 0.0002);
full.portfolio = full.portfolio.map(v => Math.round(v * 1000) / 1000);
full.invested = full.dates.map((_, i) => (i < 40 ? 1000 : i < 70 ? 3000 : 2500));
let money = 0;
full.value = full.portfolio.map((v, i) => (money = i ? money * (1 + v / 100) / (1 + full.portfolio[i - 1] / 100) + full.invested[i] - full.invested[i - 1] : 1000));
full.benchmarks = { SMH: full.benchmarks.IDX, "S&P 500": full.benchmarks.IDX.map(v => v / 2) };
full.holdings = { AAA: { close: full.value.map(v => v / 4), shares: full.dates.map(() => 3) }, BBB: { close: full.value.map(v => v / 2), shares: full.dates.map(() => 0.5) } };
full.betas = { SMH: { AAA: { beta: 1.5, days: 500, cov: 0.0015, var: 0.001 }, BBB: { beta: -0.2, days: 500, cov: -0.0002, var: 0.001 } } };
let checked = 0;
for (const method of ["twr", "xirr", "paid", "ahead", "risk"]) {
  const steps = perfSteps(full, method, "SMH");
  assert(steps.length > 3, method);
  assert(!/undefined|NaN|null/.test(JSON.stringify(steps.map(s => [s.title, s.means, s.lines, s.symbols, s.table ? s.table.rows : []]))), method);
  for (const l of steps.flatMap(s => s.lines)) {
    if (/[a-z]{2}|\d{4}-\d\d/i.test(l.put.replace(/<\/?sup>/g, ""))) continue;     // words or a date, not a sum
    const want = said(l.res);
    assert(Math.abs(work(l.put) - want) <= Math.max(Math.abs(want) * 2e-3, l.res.includes("$") ? 0.03 : 6e-5), `${method}: ${l.rule}: ${l.put} = ${work(l.put)}, not ${l.res}`);
    checked++;
  }
}
assert(checked > 20, checked);
// The results are those of the chart and the card.
const end = (m) => perfSteps(full, m, "SMH").flatMap(s => s.lines).map(l => l.res);
assert(end("ahead").includes(aheadOfRisk(full, "SMH")[99].toFixed(2) + "%"));
assert(end("paid").includes(threeWays(full, samePayments(full)).portfolio.paid.toFixed(2) + "%"));
// Too little history is said, not worked around.
assert(perfSteps({ ...made(40, 0), invested: Array(40).fill(1) }, "ahead", "IDX").at(-1).title.startsWith("Not enough"));
console.log("ok");
