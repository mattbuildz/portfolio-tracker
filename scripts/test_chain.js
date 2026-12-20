// Checks for the pure half of app/static/chain.js. Run: node scripts/test_chain.js
"use strict";
const assert = require("assert");
const path = require("path");
const { layout, edgePath, groupFor, scenarioQuestion, counts } = require(path.join(__dirname, "..", "app", "static", "chain.js"));

const layers = [{ id: "foundry", name: "Foundry" }, { id: "chips", name: "Chips" }, { id: "cloud", name: "Cloud" }];
const ents = {
  ZED: { name: "Zed", layer: "cloud" }, ACME: { name: "Acme", layer: "chips", in_app: true },
  RIVAL: { name: "Rival", layer: "chips" }, BOLT: { name: "Bolt", layer: "foundry" }, LOST: { name: "Lost", layer: "" },
};
const L = layout(ents, layers);
// Columns follow the layers, empty layers vanish, no-layer companies come last; your own companies lead a column.
assert.deepStrictEqual(L.cols.map((c) => c.name), ["Foundry", "Chips", "Cloud", "Other"]);
assert.deepStrictEqual(L.cols[1].tickers, ["ACME", "RIVAL"]);
assert.ok(L.pos.BOLT.x < L.pos.ACME.x && L.pos.ACME.x < L.pos.ZED.x && L.pos.ACME.y < L.pos.RIVAL.y);
assert.ok(L.width > L.pos.LOST.x && L.height > L.pos.RIVAL.y);
assert.deepStrictEqual(layout({ A: { name: "A", layer: "chips" } }, layers).cols.map((c) => c.id), ["chips"]);

// Paths: forward edges go right-to-left sides, same-column edges loop out to the right, backward ones mirror.
const fwd = edgePath(L.pos.BOLT, L.pos.ACME);
assert.ok(fwd.startsWith("M" + (L.pos.BOLT.x + 112)) && fwd.endsWith(" " + L.pos.ACME.x + " " + (L.pos.ACME.y + 14)));
const same = edgePath(L.pos.ACME, L.pos.RIVAL);
assert.ok(same.startsWith("M" + (L.pos.ACME.x + 112)) && /C\d+/.test(same));
const back = edgePath(L.pos.ZED, L.pos.ACME);
assert.ok(back.startsWith("M" + L.pos.ZED.x));

// One company's neighbours, grouped, confirmed ahead of guesses.
const rel = [
  { from: "BOLT", to: "ACME", kind: "supplies", status: "guess" }, { from: "XEN", to: "ACME", kind: "supplies", status: "confirmed" },
  { from: "ACME", to: "ZED", kind: "supplies", status: "confirmed" }, { from: "ACME", to: "RIVAL", kind: "competes", status: "guess" },
  { from: "RIVAL", to: "ACME", kind: "competes", status: "guess" }, { from: "ACME", to: "BOLT", kind: "invests", status: "guess" },
  { from: "ZED", to: "ACME", kind: "invests", status: "confirmed" }, { from: "ACME", to: "ZED", kind: "partner", status: "guess" },
  { from: "BOLT", to: "ZED", kind: "supplies", status: "confirmed" },
];
const g = groupFor("ACME", rel);
assert.deepStrictEqual(g.suppliers.map((r) => r.other), ["XEN", "BOLT"]);
assert.deepStrictEqual(g.customers.map((r) => r.other), ["ZED"]);
assert.strictEqual(g.competitors.length, 2);
assert.deepStrictEqual([g.stakes.length, g.holders.length, g.partners.length], [1, 1, 1]);
assert.strictEqual(groupFor("NOBODY", rel).suppliers.length, 0);

assert.deepStrictEqual(counts(rel), { confirmed: 4, guess: 5 });
const q = scenarioQuestion("Acme Chips", "ACME", "down");
assert.ok(q.startsWith("Scenariusz: Acme Chips (ACME) rozczarowuje") && q.includes("zgadywanie"));
assert.ok(scenarioQuestion("ACME", "ACME", "up").startsWith("Scenariusz: ACME wypada wyraźnie lepiej"));

console.log("test_chain.js: ok");
