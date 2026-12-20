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
assert.deepStrictEqual(states.map((s) => [s.name, s.state]), [["finnhub", "ok"], ["google", "failed"], ["sec", "partial"]]);
assert.strictEqual(states[1].text, "Google News answered 503");
assert.ok(states[2].text.includes("AMD"));
assert.deepStrictEqual(n.newsSourceStates({}, true).map((s) => s.state), ["never", "never", "never"]);
assert.strictEqual(n.newsSourceStates({}, false)[0].state, "off");
assert.ok(n.newsSourceStates({}, false)[0].text.includes("FINNHUB_API_KEY"));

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
