/* The sizing of one company, explained: every line of "How it is calculated" must
   give its result when worked out again from the numbers printed in it, and the
   last one must be the ceiling on screen. Also what the "what would change it"
   table claims. Run: node scripts/test_rebalance.js */
const assert = require("assert");
const R = require("../app/static/rebalance.js");

const day = (i) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
/* Made-up prices: a common wave every company follows a little, plus its own noise. */
function company(t, v, swing, common, seed, n = 400) {
  let price = 100, s = seed;
  const noise = () => ((s = (s * 16807) % 2147483647) / 2147483647 - .5) * 2;
  const wave = (i) => Math.sin(i * 1.7) + Math.sin(i * .37);
  return { t, v, bars: Array.from({ length: n }, (_, i) => [day(i), i ? price *= 1 + swing * (noise() * (1 - Math.abs(common)) + wave(i) * common) : price]) };
}
const book = [company("AAA", 5000, .05, .4, 11), company("BBB", 2000, .02, .5, 23), company("CCC", 900, .03, .1, 37), company("DDD", 0, .025, .3, 51)];
const hedge = [company("AAA", 500, .02, .5, 11), company("BBB", 1500, .02, .5, 23), company("NEG", 700, .02, -.5, 37)];

/* A printed line, worked out: "min(100%, 8.00% ÷ 40.22%)" → 0.1989. */
function work(text) {
  const js = text.replace(/<[^>]+>/g, "").replace(/[$,](?=\d)/g, "").replace(/−/g, "-").replace(/÷/g, "/").replace(/×/g, "*").replace(/²/g, "**2")
    .replace(/([\d.]+)%/g, "($1/100)").replace(/√(\d+)/g, "Math.sqrt($1)").replace(/√\(/g, "Math.sqrt(").replace(/min\(/g, "Math.min(");
  assert.ok(/^[\d\s.()+\-*/,a-zM]+$/.test(js), "nothing but arithmetic: " + js);
  return Function("return " + js)();
}
let lines = 0, negative = 0;
for (const rows of [book, hedge, [book[0]], book.slice(0, 2)]) for (const { t } of rows) for (const [loss, drop] of [[8, null], [8, 60], [2.5, null], [45, 30], [.5, 95], [100, 10]]) {
  const s = R.sizeCompany(rows, t, loss, drop), steps = R.sizeSteps(s), where = [t, loss, drop, rows.length].join(" ");
  if (s.parts.b < 0) negative++;
  assert.ok(steps.every(q => q.title && q.means && !/NaN|undefined|Infinity|null/.test(JSON.stringify(q))), where);
  for (const q of steps) for (const l of q.lines) {
    const got = work(l.put), said = work(l.res), step = 10 ** -(l.res.replace("%", "").split(".")[1] || "").length / (l.res.endsWith("%") ? 100 : 1);
    assert.ok(Math.abs(got - said) <= step * .51 + Math.abs(said) * 5e-4, `${where}: ${q.title}: ${l.put} = ${got}, printed ${l.res}`);
    lines++;
  }
  const last = steps.at(-1).lines[0], find = (name) => steps.find(q => q.title.startsWith(name));
  assert.strictEqual(last.res, s.weight.toFixed(1) + "%", "the last step is the ceiling on screen");
  assert.strictEqual(find("Loss limit").lines[0].res, s.byLoss.toFixed(2) + "%");
  if (rows.length > 1) {
    assert.strictEqual(find("Equal risk").lines[1].res, s.byRisk.toFixed(2) + "%");
    assert.strictEqual(find("Correlation").lines[0].res, s.corr.toFixed(2));
    assert.strictEqual(steps.length, 6);
  } else assert.strictEqual(steps.length, 5, "one company: no correlation");
}
assert.ok(lines > 500 && negative > 0, "covers a company that moves against the others");

/* Equal risk depends on which companies there are, not on how much of each is held. */
const other = book.map((r, i) => ({ ...r, v: 100 * (i + 1) }));
assert.ok(Math.abs(R.sizeCompany(book, "AAA", 8, null).byRisk - R.sizeCompany(other, "AAA", 8, null).byRisk) < 1e-9);
/* One base serves every company, and gives what each would get on its own. */
const base = R.sizeBase(book);
for (const { t } of book) assert.deepStrictEqual(R.sizeCompany(book, t, 8, null, base), R.sizeCompany(book, t, 8, null));

/* What would change it: less accepted or a deeper fall lowers the loss limit, calmer raises equal risk, more correlated lowers it. */
const s = R.sizeCompany(book, "AAA", 8, null), by = Object.fromEntries(R.sizeChanges(book, "AAA", 8, null).map(c => [c.id, c]));
assert.deepStrictEqual(Object.keys(by), ["loss", "fall", "calm", "corr"]);
assert.ok(Math.abs(by.loss.byLoss - s.byLoss / 2) < 1e-9 && by.loss.byRisk === s.byRisk);
assert.ok(Math.abs(by.fall.byLoss - R.sizeCompany(book, "AAA", 8, by.fall.to).byLoss) < 1e-9 && by.fall.byLoss < s.byLoss);
assert.ok(by.calm.byRisk > s.byRisk && by.corr.byRisk < s.byRisk && by.corr.to > s.corr);
/* The calmer row is what the app would say about a company whose days really were a quarter smaller. */
let price = 100;
const bars = book[0].bars, calm = { ...book[0], bars: bars.map(([d, c], i) => [d, i ? price *= 1 + (c / bars[i - 1][1] - 1) * .75 : price]) };
assert.ok(Math.abs(R.sizeCompany([calm, ...book.slice(1)], "AAA", 8, null).byRisk - by.calm.byRisk) < 1e-6);
assert.deepStrictEqual(R.sizeChanges([book[0]], "AAA", 8, null).map(c => c.id), ["loss", "fall"]);
console.log("ok");
