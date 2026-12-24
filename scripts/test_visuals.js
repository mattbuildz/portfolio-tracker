"use strict";
/* Checks for the arithmetic behind the pictures. Run: node scripts/test_visuals.js */
const assert = require("assert");
const V = require("../app/static/visuals.js"), R = require("../app/static/rebalance.js"), H = require("../app/static/holdings.js");
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, a + " is not " + b);

/* Treemap: areas follow the sizes, nothing leaves the box, nothing overlaps. */
for (const sizes of [[5], [60, 30, 10], [40, 20, 12, 9, 7, 5, 3, 2, 1, .5, .3, .2], [1, 1, 1, 1, 1, 1, 1]]) {
  const W = 820, HH = 548, total = sizes.reduce((a, b) => a + b, 0), boxes = V.squarify(sizes, W, HH);
  assert.strictEqual(boxes.length, sizes.length);
  boxes.forEach((b, i) => {
    near(b.w * b.h, sizes[i] / total * W * HH, 1e-3);
    assert.ok(b.x >= -1e-6 && b.y >= -1e-6 && b.x + b.w <= W + 1e-6 && b.y + b.h <= HH + 1e-6);
    boxes.slice(i + 1).forEach(c => assert.ok(b.x + b.w <= c.x + 1e-6 || c.x + c.w <= b.x + 1e-6 || b.y + b.h <= c.y + 1e-6 || c.y + c.h <= b.y + 1e-6));
  });
}
assert.deepStrictEqual(V.squarify([], 10, 10), []);

/* Price against average: a crossing splits the space, a day not held is a gap. */
let p = V.priceAgainst([10, 12, 8], [10, 10, 10], i => i * 10, v => v);
assert.ok(p.up.includes("15.00 10.00") && p.down.includes("15.00 10.00"), "both sides meet where the lines cross");
p = V.priceAgainst([10, 11, 12, 13], [null, null, 11, 11], i => i, v => v);
assert.ok(p.price.startsWith("M0.00") && p.mine.startsWith("M2.00") && (p.up.match(/M/g) || []).length === 1 && p.down === "");
p = V.priceAgainst([null, 11, null, 13], [10, 10, 10, 10], i => i, v => v);
assert.ok(p.up === "" && (p.price.match(/M/g) || []).length === 2);

/* Trades sit between two closes at their own price, and the average steps there. */
let t = V.threadTrades([90, 80], [100, 100], [{ i: 0, price: 100 }]);
assert.deepStrictEqual(t.points, [{ x: -.5, c: 100, a: 100 }, { x: 0, c: 90, a: 100 }, { x: 1, c: 80, a: 100 }]);
t = V.threadTrades([30, 28, 29], [40, 35, 35], [{ i: 1, price: 30 }]);      // a cheaper buy lowers the average at once
assert.deepStrictEqual(t.points.slice(1, 4), [{ x: .5, c: 30, a: 40 }, { x: .5, c: 30, a: 35 }, { x: 1, c: 28, a: 35 }]);
t = V.threadTrades([10, 11], [9, null], [{ i: 1, price: 12 }]);                     // sold out: the average ends at the sale
assert.deepStrictEqual(t.points.slice(1), [{ x: .5, c: 12, a: 9 }, { x: .5, c: 12, a: null }, { x: 1, c: 11, a: null }]);
t = V.threadTrades([10], [11], [{ i: 0, price: 10 }, { i: 0, price: 12 }]);
near(t.at[0], -2 / 3); near(t.at[1], -1 / 3);

/* A small chart starts at the purchase itself, on the average line. */
const pic = V.priceSvg({ close: [110, 90, 80], avg: [null, 100, 100], shares: [0, 1, 1], marks: [{ i: 1, kind: "buy", price: 100 }] });
assert.strictEqual(pic.start, .5);
near(V.dayAt(pic.marks[0].x, pic.start, 3), 0);
assert.ok(pic.html.includes(`class="pva-price" d="M0.00 ${pic.y(100).toFixed(2)}L`));
assert.strictEqual(V.dayFrom(0, pic.start, 3), 1);

/* Drift tones share one threshold; the middle of the colour scale is neutral. */
assert.deepStrictEqual([-1.1, -1, 0, 1, 1.1, null].map(V.driftTone), ["under", "ok", "ok", "ok", "over", "none"]);
assert.strictEqual(V.diverging("#808080", "#FF0000", "#00FF00", 0), "#808080");
assert.strictEqual(V.diverging("#808080", "#FF0000", "#00FF00", -3), "#ff0000");
assert.strictEqual(V.inkOn("#14713F"), "#FFFFFF");
assert.strictEqual(V.inkOn("#E3E6EA"), "#15181C");

/* Tiles sized by profit: the best earner largest, the largest loss smallest but still there. */
assert.deepStrictEqual(H.mapSizes([{ v: 9, pl: -100 }, { v: 5, pl: 100 }, { v: 1, pl: 0 }], "profit"), [40, 240, 140]);
assert.deepStrictEqual(H.mapSizes([{ v: 9, pl: 0 }, { v: 5, pl: 0 }], "profit"), [9, 5]);

/* A card's axis starts at the first day held, and a pointer finds the day it is over. */
const days = [90, 95, 99].map(i => V.dayAt(i, 90, 100));
near(days[0], 0); near(days[2], 100);
assert.deepStrictEqual(days.map(at => V.dayFrom(at, 90, 100)), [90, 95, 99]);
assert.strictEqual(V.dayAt(99, 99, 100), 50);
assert.strictEqual(V.dayFrom(80, 99, 100), 99);

/* Score: a portfolio on target is 100, one entirely in the wrong place is 0. */
near(R.onTarget([50, 50], [50, 50]), 100);
near(R.onTarget([100, 0], [0, 100]), 0);
near(R.onTarget([60, 40], [50, 50]), 90);

/* The no-sale amount is the least that leaves nobody over target. */
near(R.noSaleAmount([600, 400], [50, 50]), 200);
near(R.noSaleAmount([500, 500], [50, 50]), 0);
near(R.noSaleAmount([600, 400], [40, 40]), 200);          // targets are proportions
assert.strictEqual(R.noSaleAmount([600, 400], [0, 100]), null);
near(R.noSaleAmount([1000, 0], [50, 50]), 1000);
assert.strictEqual(R.noSaleAmount([], []), null);
for (const [held, need] of [[50000, 11000], [50000, null], [0, null], [900, 100], [1e6, 9e6]]) {
  const top = R.sliderTop(held, need);
  assert.ok(Number.isFinite(top) && top >= 1000, held + " / " + need + " -> " + top);
}
assert.ok(R.sliderTop(50000, 11000) >= 11000);
assert.ok(V.trackMax([22, 31]) === 40 && V.trackMax([100]) === 100 && V.trackMax([]) === 10, "axis end");

/* Circle: on target the slice ends on the ring, and area is proportional to weight. */
near(R.sliceRadius(20, 20), R.RING.R);
const area = (w, t) => (R.sliceRadius(w, t) ** 2 - R.RING.hole ** 2) * t;
near(area(10, 20) * 1.5, area(15, 20), 1e-6);
near(area(10, 20), area(10, 40), 1e-6);
assert.strictEqual(R.sliceRadius(90, 1), R.RING.far);
assert.ok(!/NaN/.test(R.slicePath(100, 0, 2 * Math.PI)) && !/NaN/.test(R.slicePath(100, 0, .001)));
/* Sizing: the deepest fall, equal parts of the risk, and the lower ceiling decides. */
assert.deepStrictEqual(R.worstDrop([["a", 10], ["b", 20], ["c", 15], ["d", 21], ["e", 10.5], ["f", 12]]), { drop: 50, from: "d", to: "e" });
assert.strictEqual(R.worstDrop([["a", 1], ["b", 2]]).drop, 0);
const even = (cov, w) => { const part = cov.map((row, i) => w[i] * row.reduce((a, c, j) => a + c * w[j], 0)); part.forEach(q => near(q / part[0], 1, 1e-6)); near(w.reduce((a, x) => a + x, 0), 1); };
let w2 = R.equalRisk([[4, 0], [0, 1]]);                          // twice the swings, half the weight
near(w2[0], 1 / 3); even([[4, 0], [0, 1]], w2);
const twins = [[1, .9, 0], [.9, 1, 0], [0, 0, 1]], w3 = R.equalRisk(twins);
even(twins, w3); assert.ok(w3[2] > w3[0] && Math.abs(w3[0] - w3[1]) < 1e-9, "two that move together get less each");

const day = (i) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
const walk = (f, n = 200) => { let v = 100; return Array.from({ length: n }, (_, i) => [day(i), i ? v *= 1 + f(i) : v]); };
const wild = walk(i => (i % 2 ? .04 : -.04)), calm = walk(i => (i % 4 < 2 ? .01 : -.01));
const book = [{ t: "AAA", v: 500, bars: wild }, { t: "BBB", v: 500, bars: calm }];
let z = R.sizeCompany(book, "AAA", 8, 80);
near(z.byLoss, 10); near(z.weight, 10); assert.strictEqual(z.decides, "loss");
near(z.now, 50); near(z.move, -400); near(z.lossNow, 40); near(z.lossThen, 8);
z = R.sizeCompany(book, "AAA", 50, 60);
assert.strictEqual(z.decides, "risk"); near(z.byRisk, 20, .5); near(z.lossTop, 12, .3); near(z.weight, z.byRisk, .1); assert.ok(z.fallThen < z.fallNow);
near(R.sizeCompany(book, "AAA", z.lossTop - .1, 60).byLoss, z.byRisk, .2);          // where the loss limit stops deciding
assert.strictEqual(R.sizeCompany(book, "AAA", z.lossTop - .1, 60).decides, "loss");
near(R.sizeCompany(book, "AAA", 8, null).fallBy, R.worstDrop(wild).drop);          // nothing typed: the worst fall seen
near(R.sizeCompany([book[0], { ...book[1], v: 0 }], "BBB", 8, 50).now, 0);         // a company not bought yet
z = R.sizeCompany([book[0]], "AAA", 8, 40);                                        // the only company
near(z.byRisk, 100); near(z.weight, 20); assert.strictEqual(z.corr, null);
assert.strictEqual(R.sizeCompany([{ t: "AAA", v: 1, bars: wild.slice(0, 50) }], "AAA", 8, 40), null);
/* The sizing charts: every number drawn is a number, inside the drawing, whatever is typed. */
for (const [loss, drop] of [[8, 80], [50, 60], [1, 10], [100, 100], [.5, 100], [100, 1]]) for (const rows of [book, [book[0]]]) for (const W of [280, 520]) {
  const c = { ...R.sizeCompany(rows, "AAA", loss, drop), t: "AAA", loss };
  for (const chart of [R.sizeAxis, R.sizeBarsChart, R.sizeMap]) {
    const svg = chart(c, W), H = +svg.match(/viewBox="0 0 \d+ (\d+)"/)[1];
    assert.ok(!/NaN|undefined|Infinity/.test(svg));
    for (const [, k, q] of svg.matchAll(/ (c?[xy][12]?|width)="([^"]+)"/g)) assert.ok(+q >= 0 && +q <= (k.includes("y") ? H : W), k + " " + q);
    for (const [, list] of svg.matchAll(/points="([^"]+)"/g)) for (const q of list.split(" ")) { const [x, y] = q.split(",").map(Number); assert.ok(x >= 0 && x <= W && y >= 0 && y <= H, q); }
  }
}
assert.ok(R.sizeAxis({ ...R.sizeCompany(book, "AAA", 8, 80), t: "AAA", loss: 8 }, 520).includes("Loss limit 10.0% = ceiling"));
assert.ok(R.sizeMap({ ...R.sizeCompany(book, "AAA", 8, 80), t: "AAA", loss: 8 }, 520).includes("today 50.0%, 40.0 pp over"));
console.log("ok");
