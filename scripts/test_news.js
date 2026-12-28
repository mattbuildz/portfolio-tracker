// Checks for the pure half of app/static/news.js. Run: node scripts/test_news.js
"use strict";
const assert = require("assert");
const path = require("path");
const n = require(path.join(__dirname, "..", "app", "static", "news.js"));

// Category codes become words; an unknown one is shown as it came, not hidden.
assert.strictEqual(n.newsCategory("OTHER_FACT"), "Other fact");
assert.strictEqual(n.newsCategory("NOT_ABOUT_COMPANY"), "Not about the company");
assert.strictEqual(n.newsCategory("SURPRISE"), "SURPRISE");
assert.strictEqual(n.newsCategory(null), "—");

// "17 Dec, 09:21" in the reader's own time, whatever that is; the year only when it is another year.
const local = new Date(2026, 11, 17, 9, 21).toISOString();
assert.strictEqual(n.newsWhen(local, new Date(2026, 11, 20)), "17 Dec, 09:21");
assert.strictEqual(n.newsWhen(new Date(2025, 11, 17, 18, 5).toISOString(), new Date(2026, 11, 20)), "17 Dec 2025, 18:05");
assert.strictEqual(n.newsWhen("garbage"), "");

// How long ago the last refresh was.
const now = new Date(2026, 11, 20, 12, 0);
const ago = (mins) => n.newsAgo(new Date(now.getTime() - mins * 60000).toISOString(), now);
assert.deepStrictEqual([ago(0), ago(5), ago(125), ago(60 * 24), ago(60 * 24 * 3)], ["just now", "5 min ago", "2 h ago", "1 day ago", "3 days ago"]);
assert.strictEqual(n.newsAgo(null), "never");

// Only http and https may become a link.
assert.strictEqual(n.newsSafeUrl("https://example.com/a"), "https://example.com/a");
assert.strictEqual(n.newsSafeUrl("javascript:alert(1)"), "");
assert.strictEqual(n.newsSafeUrl("data:text/html,x"), "");
assert.strictEqual(n.newsSafeUrl(undefined), "");

// Escaping: a headline is never markup.
assert.strictEqual(n.nwEsc('<img src=x onerror="a">&\''), "&lt;img src=x onerror=&quot;a&quot;&gt;&amp;&#39;");

// The status strip: which sources worked, which did not, and why.
const at = "2026-12-20T09:00:00+00:00";
const states = n.newsSourceStates({
  finnhub: { ok: true, count: 120, failed: [], error: "", at },
  google: { ok: false, count: 0, failed: ["AVGO"], error: "Google News answered 503", at },
  sec: { ok: true, count: 4, failed: ["AMD"], error: "SEC answered 500", at },
}, true);
assert.deepStrictEqual(states.map((s) => [s.name, s.state]), [["finnhub", "ok"], ["sec", "partial"]]);
assert.strictEqual(states[1].text, "4 items; none for AMD (SEC answered 500)");
assert.ok(states[1].text.includes("AMD"));
assert.deepStrictEqual(n.newsSourceStates({}, true).map((s) => s.state), ["never", "never"]);
assert.strictEqual(n.newsSourceStates({}, false)[0].state, "off");
assert.ok(n.newsSourceStates({}, false)[0].text.includes("FINNHUB_API_KEY"));

// Claude's search shows only when it ran, with what it found and what it left out.
const searched = (s) => n.newsSourceStates({ search: s }, true)[2];
assert.strictEqual(n.newsSourceStates({}, true).length, 2);
assert.deepStrictEqual(searched({ ok: true, count: 1, companies: ["SAMSUNG"], failed: [], waiting: [], left_out: 3 }),
  { name: "search", label: "Claude's search", state: "ok", text: "1 article for SAMSUNG; 3 left out: the page did not open or its date did not fit" });
assert.strictEqual(searched({ ok: true, count: 0, companies: ["SAMSUNG"], failed: ["XY"], error: "timeout", waiting: ["ZZ"], left_out: 0 }).text,
  "0 articles for SAMSUNG; failed for XY (timeout); next refresh: ZZ");
assert.strictEqual(searched({ ok: false, count: 0, companies: [], failed: ["SAMSUNG"], error: "Not signed in." }).state, "failed");

// The labels of the long analysis, and the shortcuts of a long report.
assert.deepStrictEqual([n.newsCertainty("confirmed").label, n.newsCertainty("headline").label, n.newsCertainty("x").label], ["Confirmed", "Headline only", "Reported"]);
assert.deepStrictEqual([n.newsPillar("weaker").tone, n.newsPillar(undefined).label], ["neg", "Not in the news"]);
assert.deepStrictEqual(n.newsReportCompanies("### Eksport\n## Spółki po kolei\n\n### NVDA — teza słabsza\ntext\n### BRK.B — bez zmian"), ["NVDA", "BRK.B"]);
assert.deepStrictEqual(n.newsReportCompanies(""), []);

// The counts line and the empty-state sentences.
assert.strictEqual(n.newsCountsLine({ important: 5, skipped: 4, pending: 0 }), "5 important, 4 skipped");
assert.strictEqual(n.newsCountsLine({ important: 0, skipped: 0, pending: 12 }), "0 important, 0 skipped, 12 not sorted yet");
assert.ok(n.newsEmptyText({ important: 0, skipped: 0, pending: 0 }, "important").includes("Refresh news"));
assert.ok(n.newsEmptyText({ important: 0, skipped: 0, pending: 9 }, "important").includes("Sort with Claude"));
assert.ok(n.newsEmptyText({ important: 0, skipped: 3, pending: 0 }, "important").includes("Nothing important"));

// Article text arrives with blank lines between paragraphs.
assert.deepStrictEqual(n.newsParagraphs("One.\n\nTwo.\n\n\n  \n\nThree."), ["One.", "Two.", "Three."]);
assert.deepStrictEqual(n.newsParagraphs(""), []);

console.log("test_news.js: ok");

// ---- the weekly routine: weigh, analyze, report ----
// Two scores per event; no profile means no thesis score, shown as "none".
assert.deepStrictEqual(n.newsLevelBadges({ business: "high", thesis: "medium" }).map((b) => b.text), ["Business: high", "Thesis: medium"]);
assert.deepStrictEqual(n.newsLevelBadges({ business: "medium", thesis: null }).map((b) => [b.text, b.level]), [["Business: medium", "medium"], ["Thesis: none", ""]]);
assert.deepStrictEqual(n.newsLevelBadges({ business: "weird" }).map((b) => b.level), ["", ""]);
assert.deepStrictEqual(n.newsLevelBadges(null).map((b) => b.text), ["Business: none", "Thesis: none"]);

// A company's verdict and effect become a label and a tone; an unknown value reads as unclear.
assert.deepStrictEqual(n.newsVerdict("weaker"), { label: "Thesis weaker", tone: "neg" });
assert.deepStrictEqual(n.newsVerdict("thesis_stronger"), { label: "Thesis stronger", tone: "pos" });
assert.deepStrictEqual(n.newsVerdict("whatever"), { label: "Unclear", tone: "unk" });
assert.deepStrictEqual(n.newsEffect("positive"), { label: "Positive", tone: "pos" });
assert.deepStrictEqual(n.newsEffect(undefined), { label: "Unclear", tone: "unk" });
assert.deepStrictEqual(["full_text", "mixed", "headline_only", undefined].map(n.newsBasisLabel), ["Full text", "Part full text", "Headlines only", "Headlines only"]);

// The counter next to the Analyze step: how many go on, how many are high, and whether the article limit filled.
assert.strictEqual(n.newsPassLine({ high: 5, medium: 7, articles: 31, limit: 40, filled: false }), "12 events go on (5 high) · 31 of 40 articles · limit not filled");
assert.strictEqual(n.newsPassLine({ high: 1, medium: 0, articles: 1, limit: 40, filled: false }), "1 event goes on (1 high) · 1 of 40 articles · limit not filled");
assert.ok(n.newsPassLine({ high: 30, medium: 30, articles: 40, limit: 40, filled: true }).endsWith("limit filled: the bar may be too low"));
assert.strictEqual(n.newsPassLine(null), "");

// A report written over older, shorter analyses names those companies.
assert.strictEqual(n.newsShortNote([]), "");
assert.strictEqual(n.newsShortNote(undefined), "");
assert.ok(n.newsShortNote(["MU", "AMD"]).includes("MU, AMD. Press Analyze, then Report"));

// What Analyze will cost, said before it starts.
const est = n.newsAnalyzeEstimate({ companies: 8, articles: 31 });
assert.strictEqual(est.calls, 8);
assert.ok(est.text.startsWith("8 companies, up to 31 articles to download, about 8 Sonnet calls.") && est.text.includes("more of your subscription limit than sorting"));
assert.ok(n.newsAnalyzeEstimate({ companies: 1, articles: 2 }).text.startsWith("1 company, up to 2 articles to download, about 1 Sonnet call."));
assert.strictEqual(n.newsAnalyzeEstimate(null).calls, 0);

// The soft reminder: only when the server says so.
assert.strictEqual(n.newsReminder({ remind: false, days_since: 9, new_items: 3 }), "");
assert.strictEqual(n.newsReminder(null), "");
assert.strictEqual(n.newsReminder({ remind: true, days_since: 9, new_items: 32 }), "Last report 9 days ago · 32 new headlines since");
assert.strictEqual(n.newsReminder({ remind: true, days_since: 1, new_items: 1 }), "Last report 1 day ago · 1 new headline since");
assert.strictEqual(n.newsReminder({ remind: true, days_since: null, new_items: 5 }), "No report yet · 5 new headlines");

// Citations in a report become links to the numbered sources; unsafe or missing ones stay plain numbers.
const refs = { 1: { url: "https://example.com/a" }, 2: { url: "javascript:alert(1)" }, 3: { url: "https://example.com/b(c) d" }, 4: { url: "" } };
assert.strictEqual(n.newsLinkRefs("Fact [1] and [2].", refs), "Fact [↗1](https://example.com/a) and (2).");
assert.strictEqual(n.newsLinkRefs("Two [1][3] here, list [1, 4], unknown [9].", refs),
  "Two [↗1](https://example.com/a) [↗3](https://example.com/b(c%29%20d) here, list [↗1](https://example.com/a) (4), unknown (9).");
assert.strictEqual(n.newsLinkRefs("## Heading, no refs, [a link](https://x.com)", refs), "## Heading, no refs, [a link](https://x.com)");
assert.strictEqual(n.newsLinkRefs(null, refs), "");
assert.strictEqual(n.newsLinkRefs("[1]", null), "(1)");

// ---- review fixes: gates, the loop, the report's links ----
const { renderMarkdown } = require(path.join(__dirname, "..", "app", "static", "chat.js"));
const P = (sort, weigh) => ({ sort, weigh });

// Weigh waits for this week's unsorted headlines only; older ones (todo) never hold it back.
assert.strictEqual(n.newsGates(P({ todo: 300, week_todo: 0 }, { todo: 5 })).weighOpen, true);
assert.strictEqual(n.newsGates(P({ todo: 300, week_todo: 4 }, { todo: 5 })).weighOpen, false);
// A Sort that stopped with this week's headlines left opens Weigh anyway, and says so.
const stalledSort = n.newsGates(P({ todo: 4, week_todo: 4 }, { todo: 5 }), { sortStalled: true });
assert.ok(stalledSort.weighOpen && stalledSort.weighAnyway);
assert.ok(!n.newsGates(P({ todo: 0, week_todo: 0 }, { todo: 5 }), { sortStalled: true }).weighAnyway);
// An old server answer without week_todo falls back to todo.
assert.strictEqual(n.newsGates(P({ todo: 2 }, { todo: 0 })).sortReady, false);
// Analyze waits for Weigh; a Weigh that stopped with headlines left opens it anyway.
assert.strictEqual(n.newsGates(P({ todo: 0, week_todo: 0 }, { todo: 3 })).analyzeOpen, false);
const stalledWeigh = n.newsGates(P({ todo: 0, week_todo: 0 }, { todo: 3 }), { weighStalled: true });
assert.ok(stalledWeigh.analyzeOpen && stalledWeigh.analyzeAnyway);
assert.ok(n.newsGates(P({ todo: 0, week_todo: 0 }, { todo: 0 })).analyzeOpen && !n.newsGates(P({ todo: 0, week_todo: 0 }, { todo: 0 })).analyzeAnyway);

(async () => {
  const run = (answers, opts, seen) => n.newsRunRounds(async (exclude) => {
    seen.push(exclude);
    const a = answers.shift();
    if (a instanceof Error) throw a;
    return a;
  }, Object.assign({ field: "done", rounds: 10 }, opts));

  // Companies that fail are sent back as `exclude` and not asked again; the loop ends when only they are left.
  let seen = [];
  let r = await run([{ done: 1, pending: 3, runnable: 2, failed: ["BAD"] }, { done: 2, pending: 1, runnable: 0, failed: [] }], {}, seen);
  assert.deepStrictEqual(seen, [[], ["BAD"]]);
  assert.strictEqual(r.total, 3); assert.deepStrictEqual(r.failed, ["BAD"]); assert.strictEqual(r.left, 1); assert.ok(r.stalled);
  // A request that does nothing and fails nobody new ends the loop (no endless asking); one that fails somebody new does not.
  seen = [];
  r = await run([{ done: 0, pending: 4, runnable: 4, failed: [] }, { done: 5, pending: 0, runnable: 0 }], {}, seen);
  assert.strictEqual(seen.length, 1); assert.strictEqual(r.total, 0); assert.ok(r.stalled);
  seen = [];
  r = await run([{ done: 0, pending: 4, runnable: 3, failed: ["A"] }, { done: 0, pending: 4, runnable: 2, failed: ["B"] }, { done: 3, pending: 0, runnable: 0 }], {}, seen);
  assert.deepStrictEqual(seen, [[], ["A"], ["A", "B"]]); assert.strictEqual(r.total, 3); assert.ok(!r.stalled);
  // Companies already excluded when it starts stay excluded; profile errors are collected.
  seen = [];
  r = await run([{ done: 1, pending: 0, runnable: 0, profile_errors: ["X"] }], { exclude: ["Z"] }, seen);
  assert.deepStrictEqual(seen, [["Z"]]); assert.deepStrictEqual(r.noProfile, ["X"]);
  // An error answer keeps what was done and stops; a thrown request does the same.
  seen = [];
  r = await run([{ done: 2, pending: 5, runnable: 5 }, { done: 0, pending: 5, error: "not signed in" }], {}, seen);
  assert.strictEqual(r.total, 2); assert.strictEqual(r.failure, "not signed in"); assert.strictEqual(seen.length, 2);
  r = await run([{ done: 2, pending: 5, runnable: 5 }, new Error("network down")], {}, []);
  assert.strictEqual(r.total, 2); assert.strictEqual(r.failure, "network down");
  // Stop ends it before the next request and is not "stalled"; the round cap ends it too.
  let stop = false;
  r = await run([{ done: 1, pending: 9, runnable: 9 }, { done: 1, pending: 8, runnable: 8 }], { stopped: () => stop, after: () => { stop = true; } }, []);
  assert.strictEqual(r.total, 1); assert.ok(r.stoppedByUser && !r.stalled);
  seen = [];
  r = await run(Array.from({ length: 5 }, () => ({ done: 1, pending: 9, runnable: 9 })), { rounds: 3 }, seen);
  assert.strictEqual(seen.length, 3); assert.strictEqual(r.total, 3);
  // The answers of a company that did not come back do not turn the filled flag off by accident.
  r = await run([{ done: 1, pending: 0, runnable: 0, selection: { filled: true } }], {}, []);
  assert.ok(r.filled);

  // A report is Markdown from a model: its links and HTML never become script.
  const hostile = "Fact [1] and [2] <img src=x onerror=alert(1)> <script>alert(1)</script> [x](javascript:alert(1))";
  const html = renderMarkdown(n.newsLinkRefs(hostile, { 1: { url: "https://example.com/a" }, 2: { url: "javascript:alert(1)" } }));
  assert.ok(!/<script|<img|href="javascript|onerror=[^&]/i.test(html.replace(/&lt;[^&]*?&gt;/g, "")), html);
  assert.ok(html.includes('href="https://example.com/a"') && !html.includes('href="javascript'));
  assert.ok(html.includes("&lt;script&gt;"));

  // Run all: the steps in order; a "bad" note or Stop ends it before the next one.
  const ran = [], step = (name, kind) => async () => { ran.push(name); return { kind: kind || "ok", text: name + "." }; };
  let done = await n.newsRunAll([step("a"), step("b")], () => false);
  assert.deepStrictEqual(ran, ["a", "b"]); assert.deepStrictEqual(done, { kind: "ok", text: "a. b." });
  ran.length = 0;
  done = await n.newsRunAll([step("a", "bad"), step("b")], () => false);
  assert.deepStrictEqual(ran, ["a"]); assert.strictEqual(done.kind, "bad");
  ran.length = 0;
  done = await n.newsRunAll([step("a"), step("b")], () => true);
  assert.deepStrictEqual(ran, ["a"]); assert.ok(done.text.includes("Stopped"));

  console.log("test_news.js (review fixes): ok");
})().catch((err) => { console.error(err); process.exit(1); });

// ---- the tiles ----
// Close to breaking the thesis comes first, then a verdict that changed something, then a quiet one, then no verdict.
const verdict = (v, close) => ({ verdict: v, breaks_thesis: { close: !!close } });
const ranks = [n.newsTileRank(verdict("unchanged", true), 0), n.newsTileRank(verdict("weaker"), 0), n.newsTileRank(verdict("thesis_stronger"), 3), n.newsTileRank(verdict("unclear"), 3), n.newsTileRank(verdict("unchanged"), 9),
  n.newsTileRank(undefined, 40), n.newsTileRank(undefined, 1), n.newsTileRank(undefined, 0, 5), n.newsTileRank(undefined, 0)];
assert.deepStrictEqual(ranks, ranks.slice().sort((a, b) => b - a)); assert.strictEqual(new Set(ranks).size, ranks.length);
// Tile widths always fill their rows of 12.
for (let k = 1; k < 30; k++) {
  const spans = n.newsSpans(k); let row = 0;
  assert.strictEqual(spans.length, k);
  spans.forEach((s) => { row += s; assert.ok(row <= 12, k + ": " + spans); if (row === 12) row = 0; });
  assert.strictEqual(row, 0, k + ": " + spans);
}
// A tile's few headlines: what waits is shown, but never instead of the important ones; the skipped fill what is left.
const ids = (p, i, s, room) => n.newsPick(Array(p).fill("p"), Array(i).fill("i"), Array(s).fill("s"), room).join("");
assert.strictEqual(ids(1, 2, 9, 5), "piiss"); assert.strictEqual(ids(30, 9, 0, 5), "ppiii"); assert.strictEqual(ids(30, 0, 9, 5), "ppppp");
assert.strictEqual(ids(0, 1, 1, 5), "is"); assert.strictEqual(ids(1, 3, 2, 5), "piiiss", "one over the room is shown, not counted");
// What stands in for a verdict that is not there yet.
const co = (o) => n.newsCompanyState(Object.assign({ events: [], pending: 0, important: 0, skipped: 0, busy: "" }, o));
assert.strictEqual(co({ events: [{ selected: true }] }), "Waiting for Analyze."); assert.ok(co({ events: [{ selected: true }], busy: "analyze" }).includes("reading"));
assert.strictEqual(co({ events: [{ selected: false }] }), "No verdict: no event goes on."); assert.strictEqual(co({ pending: 2 }), "Nothing is sorted yet.");
assert.strictEqual(co({ important: 1, pending: 2 }), "Nothing is weighed yet."); assert.ok(co({ skipped: 3 }).includes("skipped")); assert.strictEqual(co({}), "No news yet.");
// The first points of a report, as plain text.
assert.deepStrictEqual(n.newsReportGist("## Najważniejsze\n- **AVGO**: rekord [1][2].\n* MU czeka [3, 4]\n1. Trzeci\n- Czwarty\n\n## Dalej\n- x"), ["AVGO: rekord.", "MU czeka", "Trzeci"]);
assert.deepStrictEqual(n.newsReportGist("# T\n\nJedno zdanie.\n## B\nInne"), ["Jedno zdanie."]); assert.deepStrictEqual(n.newsReportGist(null), []);
console.log("test_news.js (tiles): ok");
