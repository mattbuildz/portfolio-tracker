// Checks for the pure half of app/static/chat.js. Run: node scripts/test_chat.js
"use strict";
const assert = require("assert");
const path = require("path");
const { renderMarkdown, inline, splitLines, toolLabel, fmtTokens, resetText, meterTone, chatTitle, upsertChat, whenText, withFiles, fileProblem, mediaType, binaryProblem } = require(path.join(__dirname, "..", "app", "static", "chat.js"));

// Nothing the model writes becomes markup.
assert.strictEqual(renderMarkdown("<script>alert(1)</script>"), "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>");
assert.ok(!renderMarkdown("[x](javascript:alert(1))").includes("<a"));
assert.ok(!renderMarkdown('[x](https://a.b/"onmouseover="x)').includes('"onmouseover'));
assert.strictEqual(inline("**bold** and *it* and `a<b`"), "<strong>bold</strong> and <em>it</em> and <code>a&lt;b</code>");
assert.strictEqual(inline("snake_case_name and 2*3*4"), "snake_case_name and 2*3*4");
assert.ok(inline("[site](https://example.com/a?b=1&c=2)").includes('href="https://example.com/a?b=1&amp;c=2"'));
assert.ok(inline("[site](https://example.com)").includes('rel="noopener noreferrer"'));

// A scenario answer: a table, then a heading and a paragraph.
const table = "| Spółka | Efekt | Dowód |\n|---|:-:|---|\n| AMD | zależy | zgadywanie |\n| SNOW | bez wpływu | `profil.json` |\n\n### Co by to obaliło\nMicron mówi inaczej.";
const html = renderMarkdown(table);
assert.ok(html.startsWith('<div class="a-table"><table><thead><tr><th>Spółka</th><th>Efekt</th><th>Dowód</th></tr></thead>'));
assert.strictEqual((html.match(/<tr>/g) || []).length, 3);
assert.ok(html.includes("<td>AMD</td><td>zależy</td><td>zgadywanie</td>"));
assert.ok(html.includes("<code>profil.json</code>"));
assert.ok(html.includes("<h4>Co by to obaliło</h4><p>Micron mówi inaczej.</p>"));
// A table cut off mid-stream still renders what there is.
assert.ok(renderMarkdown("| a | b |\n|---|---|\n| 1").includes("<td>1</td><td></td>"));

// Lists, rules, quotes, fences (an open fence is closed by the end of the text).
assert.strictEqual(renderMarkdown("- a\n- b"), "<ul><li>a</li><li>b</li></ul>");
assert.strictEqual(renderMarkdown("1. a\n2) b"), "<ol><li>a</li><li>b</li></ol>");
assert.strictEqual(renderMarkdown("a\n---\nb"), "<p>a</p><hr><p>b</p>");
assert.strictEqual(renderMarkdown("> q"), "<blockquote><p>q</p></blockquote>");
assert.strictEqual(renderMarkdown("```\nx<y\n```"), "<pre><code>x&lt;y</code></pre>");
assert.strictEqual(renderMarkdown("```\nx"), "<pre><code>x</code></pre>");
assert.strictEqual(renderMarkdown("one\ntwo\n\nthree"), "<p>one two</p><p>three</p>");
assert.strictEqual(renderMarkdown(""), "");

// Events end at a newline, whatever the chunk boundaries are.
let got = splitLines("", '{"a":1}\n{"b"');
assert.deepStrictEqual(got, { lines: ['{"a":1}'], rest: '{"b"' });
got = splitLines(got.rest, ':2}\n\n');
assert.deepStrictEqual(got, { lines: ['{"b":2}'], rest: "" });

assert.strictEqual(toolLabel("WebSearch", "micron guidance"), "Searching the web: micron guidance");
assert.strictEqual(toolLabel("Read", ""), "Reading a file…");
assert.strictEqual(toolLabel("Mystery", ""), "Using Mystery…");

assert.deepStrictEqual([fmtTokens(950), fmtTokens(1234), fmtTokens(23456), fmtTokens(1234567)], ["950", "1.2k", "23k", "1.23M"]);
assert.strictEqual(resetText(0), "");
assert.strictEqual(resetText(1000, 2000 * 1000), "");                       // already passed
assert.ok(/in 2 h 10 min$/.test(resetText(1000 + 130 * 60, 1000 * 1000)));
assert.deepStrictEqual([meterTone(0.2), meterTone(0.75), meterTone(0.95)], ["ok", "warm", "hot"]);

// The list of saved chats: a title from the first question, newest first, capped.
assert.strictEqual(chatTitle("  Which   of my holdings\n gain? "), "Which of my holdings gain?");
assert.strictEqual(chatTitle(""), "New chat");
assert.strictEqual(chatTitle("x".repeat(100)).length, 58);
assert.ok(chatTitle("x".repeat(100)).endsWith("…"));
let saved = upsertChat([], { id: "a", updated: 1 });
saved = upsertChat(saved, { id: "b", updated: 3 });
saved = upsertChat(saved, { id: "a", updated: 5, title: "again" });          // same chat: replaced, moved to the top
assert.deepStrictEqual(saved.map((c) => c.id), ["a", "b"]);
assert.strictEqual(saved[0].title, "again");
assert.strictEqual(upsertChat(saved, { id: "c", updated: 9 }, 2).length, 2);
const noon = new Date(2026, 11, 20, 12, 0).getTime();
assert.ok(whenText(new Date(2026, 11, 20, 9, 5).getTime(), noon).startsWith("Today "));
assert.ok(whenText(new Date(2026, 11, 19, 9, 5).getTime(), noon).startsWith("Yesterday "));
assert.ok(!/Today|Yesterday/.test(whenText(new Date(2026, 10, 2).getTime(), noon)));

// attached files: inside the message, between marks; binary and oversized ones are refused
const msg = withFiles("What is this?", [{ name: 'a"<b>.md', text: "# Title" }]);
assert.strictEqual(msg, 'What is this?\n\n<attached-file name="a__b_.md">\n# Title\n</attached-file>');
assert.strictEqual(withFiles("Hi", []), "Hi");
assert.strictEqual(fileProblem("a.md", "text", []), "");
assert.ok(fileProblem("x.zip", "PK\u0000", []).includes("cannot be attached"));
// PDFs and pictures are recognised, size-capped, and stay out of the message text
assert.strictEqual(mediaType("Report.PDF", ""), "application/pdf");
assert.strictEqual(mediaType("chart.png", "image/png"), "image/png");
assert.strictEqual(mediaType("photo.heic", "image/heic"), "");
assert.strictEqual(binaryProblem("a.png", "image/png", 1000, []), "");
assert.ok(binaryProblem("a.png", "image/png", 4e6, []).includes("3.7 MB"));
assert.ok(binaryProblem("a.pdf", "application/pdf", 15e6, [{ name: "b", size: 8e6 }]).includes("20 MB"));
assert.strictEqual(withFiles("Hi", [{ name: "a.pdf", media: "application/pdf", data: "QQ==", size: 1 }]), "Hi");
assert.ok(fileProblem("b.md", "x".repeat(300000), [{ name: "a", text: "x".repeat(300000) }]).includes("too big"));

console.log("test_chat.js: ok");
