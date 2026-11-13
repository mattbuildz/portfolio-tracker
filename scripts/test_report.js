// Checks for the pure half of app/static/report.js. Run: node scripts/test_report.js
"use strict";
const assert = require("assert");
const path = require("path");
const r = require(path.join(__dirname, "..", "app", "static", "report.js"));

const citations = {
  c1: { source: "s1", quote: "Gross margin increased to 75.0%" },
  c2: { source: "s2", quote: "Free cash flow $127.5" },
  c3: { source: "s1", quote: "Net cash provided by operating activities" },
  c9: { source: "s4", quote: "Never mentioned in the text" },
};
const report = {
  gist: ["Marża rośnie.[c2]", "Gotówka też.[c1]"],
  sections: [
    { id: "a", title: "Pierwsza", blocks: [{ type: "p", text: "Tekst [c1] i [c3] oraz [c404]." }, { type: "chart", ref: "segments" },
                                           { type: "kpis", items: [{ label: "x", value: "y", sub: "[c3]" }] }] },
    { id: "b", title: "Druga", blocks: [{ type: "list", items: ["Punkt [c3]", "Punkt bez przypisu"] }, { text: "Blok bez typu [c2]." }] },
  ],
};
const sources = [
  { key: "s1", doc: "10-Q", id: "0001", date: "2026-11-03", trust: "A", url: "https://www.sec.gov/a.htm" },
  { key: "s2", doc: "8-K", id: "0002", date: "2026-11-02", trust: "A", kind: "company" },
  { key: "s3", doc: "Blog o spółce", trust: "D", kind: "press" },
  { key: "s4", doc: "Cytat nigdzie nie użyty", trust: "B" },
  { doc: "Stary wpis bez klucza", id: "0007", trust: "A" },
  { key: "s5", doc: "Notatka", trust: "A", path: "spolki/LITE.md" },
];

// ---- numbering: order of first appearance, gist first; a missing citation takes no number
assert.deepStrictEqual(r.reportTexts({ gist: "jeden", sections: [] }), ["jeden"]);
assert.strictEqual(r.reportTexts(report).filter(t => t.includes("[c3]")).length, 2, "list items count, kpi sub does not");
const numbers = r.numberCitations(report, citations);
assert.deepStrictEqual({ ...numbers }, { c2: 1, c1: 2, c3: 3 });
assert.strictEqual(numbers.c404, undefined);
assert.strictEqual(numbers.c9, undefined, "a citation nothing points at gets no number");
assert.strictEqual(Object.keys(r.numberCitations(null, citations)).length, 0);

// ---- reading time
assert.strictEqual(r.readingMinutes({ read_minutes: 14 }), 14);
assert.strictEqual(r.readingMinutes({ gist: ["słowo ".repeat(450)] }), 3);
assert.strictEqual(r.readingMinutes({ gist: ["krótko"] }), 1);
assert.strictEqual(r.readingMinutes(null), 0);

// ---- kinds and groups
assert.strictEqual(r.sourceKind({ path: "x", trust: "A" }), "vault");
assert.strictEqual(r.sourceKind({ kind: "filing" }), "company");
assert.strictEqual(r.sourceKind({ kind: "analyst", trust: "A" }), "press");
assert.strictEqual(r.sourceKind({ trust: "A" }), "company", "no kind: trust A is a filing");
assert.strictEqual(r.sourceKind({ trust: "C" }), "press");

const groups = Object.fromEntries(r.sourceGroups({ report, citations, sources }).map(g => [g.id, g.items.map(i => i.doc)]));
assert.deepStrictEqual(groups.company, ["8-K", "10-Q"], "ordered by the first footnote that cites them (c2=1, c1=2)");
assert.deepStrictEqual(groups.press, [], "the blog is uncited, so it is not here");
assert.deepStrictEqual(groups.uncited.sort(), ["Blog o spółce", "Cytat nigdzie nie użyty", "Notatka", "Stary wpis bez klucza"].sort());
const tenQ = r.sourceGroups({ report, citations, sources })[0].items.find(i => i.doc === "10-Q");
assert.deepStrictEqual(tenQ.cited, [2, 3], "10-Q is behind footnotes 2 and 3");

// without a report nothing can be called uncited: the three kinds only
const plain = r.sourceGroups({ sources });
assert.deepStrictEqual(plain.map(g => g.items.length), [3, 2, 1, 0], plain);
assert.deepStrictEqual(r.sourceGroups({}).map(g => g.items.length), [0, 0, 0, 0]);

// ---- text to HTML
const ctx = () => ({ numbers, citations, glossary: { backlog: "zamówienia przyjęte, jeszcze niedostarczone" }, seen: {} });
let html = r.markText("Rośnie [c1] i [c1] oraz [c404].", ctx());
assert.strictEqual((html.match(/class="rp-fn"/g) || []).length, 2);
assert.strictEqual((html.match(/id="fn-ref-c1"/g) || []).length, 1, "only the first mention is the anchor");
assert.ok(html.includes(">2<") && html.includes('class="rp-fn-missing"'), html);
html = r.markText("Duży [g:backlog] i [g:backlog|zaległości] oraz [g:nieznane|słowo].", ctx());
assert.strictEqual((html.match(/class="rp-term"/g) || []).length, 2);
assert.ok(html.includes(">backlog<") && html.includes(">zaległości<") && html.includes("oraz słowo."), html);
// the profile is data, not markup
html = r.markText('<img src=x onerror="boom()"> & [c1] [g:<b>]', ctx());
assert.ok(!html.includes("<img") && html.includes("&lt;img") && html.includes("&amp;"), html);
assert.ok(!html.includes("<b>"), html);
assert.strictEqual(r.rpUrl("https://example.com/a?b=1"), "https://example.com/a?b=1");
assert.strictEqual(r.rpUrl("javascript:alert(1)"), null);
assert.strictEqual(r.rpUrl('https://x.test/" onclick="y'), null);
assert.strictEqual(r.rpUrl(undefined), null);

// ---- a chart block may reword its card, but only with strings and only these four fields
assert.deepStrictEqual(r.chartOverrides({ type: "chart", ref: "x", note: "n", title: "t", points: [1], source: 5, extra: "e" }), { title: "t", note: "n" });
assert.deepStrictEqual(r.chartOverrides({ type: "chart", ref: "x" }), {});

// ---- further documents: http(s) only
assert.deepStrictEqual(r.alsoUrls({ also_urls: ["https://a.test/x.htm", "javascript:alert(1)", "ftp://b.test", 7] }), ["https://a.test/x.htm"]);
assert.deepStrictEqual(r.alsoUrls({}), []);
assert.deepStrictEqual(r.alsoUrls(null), []);

console.log("ok");
