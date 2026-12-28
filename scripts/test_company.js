"use strict";
/* Checks for the company page: which profile gets which tiles and tabs, whose
   documents its sources are, and the numbers behind the thesis scale and the
   capacity squares. Run: node scripts/test_company.js */
const assert = require("assert"), fs = require("fs"), path = require("path"), vm = require("vm");

const at = (f) => path.join(__dirname, "..", "app", "static", f), quiet = { addEventListener() {} };
const ctx = vm.createContext({ console, window: quiet, document: quiet, $: () => quiet, TABS: [], SERVER: {}, M: { scope: () => ({ signal: quiet, still: () => true }) },
  computed: () => ({ rows: [] }), money: (v) => "$" + v, stampText: () => "", readingMinutes: () => 3 });
for (const f of ["company.js", "price.js", "financials.js"]) vm.runInContext(fs.readFileSync(at(f), "utf8"), ctx, { filename: f });
const run = (code, vars = {}) => { Object.assign(ctx, vars); return vm.runInContext(code, ctx); };
const show = (profile) => run('COMPANY = "AAA"; PROFILE = P; ({ tabs: companyTabs().map(t => t[0]).join(), tiles: coTiles().map(t => t.id).join(), figures: figures().map(f => f.name + " " + f.value).join("; ") })', { P: profile });

// Without a profile the price, the news and the transcripts are still there.
assert.deepStrictEqual({ ...show(null) }, { tabs: "overview,financials", tiles: "news,transcript", figures: "Price no quote" });
// A short profile gets the thesis tile, which says what is missing, and nothing else that would be empty.
assert.strictEqual(show({ status: { value: "confirmed" }, headline: "x" }).tiles, "thesis,news,transcript");
const bare = run("thesisHtml({})");
assert.ok(/no summary/.test(bare) && /nothing to put on the scale/.test(bare) && /not set in the profile/.test(bare) && !/wt-scene/.test(bare));
// A full one gets a tile per block; an empty list gives no tile, and a null inside a list is skipped.
const full = { lang: "pl", thesis: { pillars: [{ title: "A" }, null, { title: "B" }] }, invalidation: [{ condition: "x", triggered: true, effect: "broken" }, { condition: "<b>", effect: "weakened" }],
  risks: [{ title: "r" }], disputes: [], signals: [{ kind: "roadmap", title: "s" }], sources: [{ doc: "10-Q" }], report: { sections: [{ title: "x" }] },
  charts: { quarterly_revenue: { points: [{ q: "Q1 FY26", rev: 320 }, { q: "Q2 FY26", rev: 400, guidance: true }] }, segments: { points: [] }, annual_revenue: { points: [{ year: "FY26", value: 1.5, forecast: true }] } } };
const seen = show(full);
assert.strictEqual(seen.tabs, "overview,financials,outlook,report,sources");
assert.strictEqual(seen.tiles, "thesis,risks,outlook,report,news,transcript,sources");
assert.strictEqual(seen.figures, "Kurs brak notowania; Przychód kwartalny 320 mln $; Przychód roczny 1,5 mld $");   // the last quarter reported, not the one guided
const html = run("thesisHtml(P)");
assert.ok(/2 filary/.test(html) && html.includes("&lt;b&gt;") && !html.includes("<b></b>"));

// Company documents are the company's even when the profile does not say so; what it does say stays.
const kind = (s) => run("docKind(S).kind", { S: s });
assert.strictEqual(kind({ doc: "10-Q, Q3 FY2026" }), "filing");
assert.strictEqual(kind({ doc: "Annual report", id: "0001730168-25-000121" }), "filing");
assert.strictEqual(kind({ doc: "Q3 FY2026 earnings call" }), "company");
assert.strictEqual(kind({ doc: "Why the 10-K matters, a blog" }), undefined);
assert.strictEqual(kind({ doc: "10-Q", kind: "press" }), "press");

// The squares and the words read one count: 345 / 20 is about 17 gigawatts, so 17 squares, not 18.
const gw = { gw: 30, per_gw_low: 20, per_gw_high: 30, guided: 345, text: "" }, strip = run("P = { hidden_assumption: A }; PROFILE = P; assumptionPart(A).html", { A: gw });
assert.strictEqual((strip.match(/class="(on|half)"/g) || []).length, 17);
assert.ok(strip.includes("≈17 units") && strip.includes("≈11 units"));

// Polish counts, money in the unit that fits, axes that divide by four.
run('PROFILE = { lang: "pl" }');
assert.deepStrictEqual([1, 3, 5, 12, 22, 25].map(n => run('plural(N, "", ["filar", "filary", "filarów"])', { N: n })), ["1 filar", "3 filary", "5 filarów", "12 filarów", "22 filary", "25 filarów"]);
run("PROFILE = null");
assert.deepStrictEqual([run("dollars(16700)"), run("dollars(320)"), run("dollars(320, 5000)"), run("dollars(0)")], ["$16.7B", "$320M", "$0.3B", "$0"]);
for (const v of [0.3, 7, 34.8, 173.4]) { const top = run("niceMax(V)", { V: v }); assert.ok(top >= v && top < v * 2.01); }

// Every name the back button can carry is a tab of the page, and every tab has one.
const tabs = [...fs.readFileSync(at("index.html"), "utf8").matchAll(/id="tab-([a-z]+)"/g)].map(m => m[1]).filter(t => t !== "company");
assert.deepStrictEqual(Object.keys(run("CO_BACK")).sort(), tabs.sort());
assert.strictEqual(run("CO_BACK.chain"), "Supply chain");

console.log("test_company: ok");
