// Checks for the pure half of app/static/chain-designs.js. Run: node scripts/test_chain_designs.js
"use strict";
const assert = require("assert");
const path = require("path");
const { VERSIONS, groups, ripple, routes, examples, reach } = require(path.join(__dirname, "..", "app", "static", "chain-designs.js"));

// Numbered 1 to 8, every view has at least one.
assert.deepStrictEqual(VERSIONS.map((v) => v.n), [1, 2, 3, 4, 5, 6, 7, 8]);
assert.deepStrictEqual([...new Set(VERSIONS.map((v) => v.view))], ["company", "whole", "table"]);

const link = (from, to, kind, status, short) => ({ from, to, kind: kind || "supplies", status: status || "confirmed", short });
const ents = { MILL: {}, CHIP: { in_app: true }, BOX: { in_app: true }, CLOUD: {}, LAB: { in_app: true }, RIVAL: {}, ALONE: {} };
const rel = [
  link("MILL", "CHIP", "supplies", "confirmed", "Wafers"), link("CHIP", "BOX", "supplies", "guess", "Chips"), link("CHIP", "CLOUD", "supplies", "confirmed", "Chips"),
  link("BOX", "CLOUD", "supplies", "confirmed", "Servers"), link("CLOUD", "LAB", "supplies", "confirmed", "Compute"), link("BOX", "LAB"),
  link("CHIP", "RIVAL", "competes"), link("CHIP", "LAB", "invests"), link("CLOUD", "CHIP", "partner"),
];

// Four groups; confirmed first; the wording says who invests in whom.
const g = groups("CHIP", rel, ents, (t) => t);
assert.deepStrictEqual([g.sup, g.cus, g.riv, g.tie].map((l) => l.map((x) => x.o)), [["MILL"], ["CLOUD", "BOX"], ["RIVAL"], ["LAB", "CLOUD"]]);
assert.strictEqual(g.tie.find((x) => x.o === "LAB").tag, "CHIP invests in it");
assert.strictEqual(groups("LAB", rel, ents, (t) => t).tie[0].tag, "invests in LAB")   // read as "CHIP invests in LAB";
assert.deepStrictEqual(Object.values(groups("ALONE", rel, ents, (t) => t)).flat(), []);

// Two steps down: each company once, at its nearest step; a guess on the way makes the end a guess unless another way is sure.
const down = ripple("CHIP", rel, false);
assert.deepStrictEqual(down.one.map((x) => [x.o, x.guess]), [["BOX", true], ["CLOUD", false]]);
assert.deepStrictEqual(down.two.map((x) => [x.o, x.guess, x.vias]), [["LAB", false, ["BOX", "CLOUD"]]]);
assert.strictEqual(ripple("CHIP", rel.filter((r) => r.from !== "CLOUD"), false).two[0].guess, true);
const up = ripple("CLOUD", rel, true);
assert.deepStrictEqual([up.one.map((x) => x.o), up.two.map((x) => x.o)], [["CHIP", "BOX"], ["MILL"]]);
assert.deepStrictEqual(ripple("ALONE", rel, true), { one: [], two: [] });

// The shortest ways only, never through a rivalry, the delivery ahead of a stake.
const way = (a, b, r) => routes(a, b, r || rel).map((p) => p.map((s) => s.t).join(">"));
assert.deepStrictEqual(way("MILL", "LAB"), ["MILL>CHIP>LAB"]);
assert.deepStrictEqual(way("MILL", "LAB", rel.filter((r) => r.kind === "supplies")).sort(), ["MILL>CHIP>BOX>LAB", "MILL>CHIP>CLOUD>LAB"]);
assert.deepStrictEqual(way("CHIP", "RIVAL"), []);
assert.deepStrictEqual(way("CHIP", "CHIP"), []);
assert.strictEqual(routes("CHIP", "CLOUD", rel)[0][1].r.kind, "supplies");
assert.deepStrictEqual(examples(["MILL", "LAB", "CHIP"], rel), [["MILL", "LAB"]]);
assert.deepStrictEqual(examples([], rel), []);

// The whole route up and down, and it ends when deliveries go in a circle.
const links = rel.filter((r) => r.kind === "supplies").concat(link("LAB", "MILL"));
assert.deepStrictEqual([...reach("CLOUD", links.slice(0, -1), true).seen].sort(), ["BOX", "CHIP", "MILL"]);
assert.deepStrictEqual([...reach("CLOUD", links.slice(0, -1), false).seen], ["LAB"]);
assert.strictEqual(reach("CHIP", links, false).seen.size, 4);

console.log("test_chain_designs.js: ok");
