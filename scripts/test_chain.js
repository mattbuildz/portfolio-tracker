// Checks for the pure half of app/static/chain.js. Run: node scripts/test_chain.js
"use strict";
const assert = require("assert");
const path = require("path");
const { layerRows, companyGraph, rolesFor, defaultCompany, findCompanies, shortName, fit, groupFor, scenarioQuestion, counts } = require(path.join(__dirname, "..", "app", "static", "chain.js"));

const layers = [{ id: "foundry", name: "Foundry" }, { id: "chips", name: "Chips" }, { id: "cloud", name: "Cloud" }];
const ents = {
  ZED: { name: "Zed", layer: "cloud" }, ACME: { name: "Acme", layer: "chips", in_app: true },
  RIVAL: { name: "Rival", layer: "chips" }, BOLT: { name: "Bolt", layer: "foundry" }, LOST: { name: "Lost", layer: "" },
};
// Rows follow the layers, empty layers vanish, no-layer companies come last; your own companies lead a row.
const rows = layerRows(ents, layers);
assert.deepStrictEqual(rows.map((r) => r.name), ["Foundry", "Chips", "Cloud", "Other"]);
assert.deepStrictEqual(rows[1].tickers, ["ACME", "RIVAL"]);
assert.deepStrictEqual(layerRows({ A: { name: "A", layer: "chips" } }, layers).map((r) => r.id), ["chips"]);
assert.strictEqual(fit("Semiconductor", 60, 6), "Semicondu\u2026");
const named = { A: { name: "Advanced Micro Devices" }, B: { name: "Nebius" }, C: { name: "Micron Technology", short: "Micron" } };
assert.deepStrictEqual(["A", "B", "C", "D"].map((t) => shortName(named, t)), ["A", "Nebius", "Micron", "D"]);
assert.strictEqual(fit("Short", 60, 6), "Short");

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

// The trade between two companies wins over a stake or a partnership.
const roles = rolesFor("ACME", rel);
assert.deepStrictEqual([roles.BOLT, roles.ZED.role, roles.RIVAL.role], [{ role: "supplier", guess: true }, "customer", "rival"]);
// The screen opens on your best-connected company; without one of yours, on the best-connected one.
assert.strictEqual(defaultCompany(ents, rel), "ACME");
assert.strictEqual(defaultCompany({ BOLT: {}, ZED: {} }, [{ from: "BOLT", to: "ZED" }]), "BOLT");
assert.strictEqual(defaultCompany({}, []), "");

// The search: ticker or name, the closest first, yours ahead; nothing typed lists all of them.
assert.deepStrictEqual(findCompanies(ents, ""), ["ACME", "BOLT", "LOST", "RIVAL", "ZED"]);
const firms = { MU: { name: "Micron Technology", in_app: true }, MSFT: { name: "Microsoft", in_app: true }, MCHP: { name: "Microchip" }, TSM: { name: "Taiwan Semiconductor", short: "TSMC" } };
assert.deepStrictEqual(findCompanies(firms, " MICRO "), ["MU", "MSFT", "MCHP"]);
assert.deepStrictEqual(findCompanies(firms, "micros"), ["MSFT"]);
assert.deepStrictEqual(findCompanies(firms, "mu"), ["MU"]);
assert.deepStrictEqual(findCompanies(firms, "tsmc"), ["TSM"]);
assert.deepStrictEqual(findCompanies(firms, "semi"), ["TSM"]);
assert.deepStrictEqual(findCompanies(firms, "xyz"), []);

/* The graph of one company. Whatever the width and however many neighbours: no box on
   another box, no line through a box, no label on a box, nothing past the edges. */
const overlap = (a, b) => a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;
function checkGraph(ticker, e, r, width) {
  const G = companyGraph(ticker, e, r, width), at = ticker + " at " + width;
  G.boxes.forEach((a, i) => {
    assert.ok(a.x >= -0.01 && a.x + a.w <= G.width + 0.01 && a.y >= 0 && a.y + a.h <= G.height, at + ": outside: " + a.t);
    G.boxes.slice(i + 1).forEach((b) => assert.ok(!overlap(a, b), at + ": " + a.t + " on " + b.t));
  });
  const segs = G.lines.flatMap((l) => l.pts.slice(1).map((p, i) => {
    const q = l.pts[i];
    return { x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), w: Math.abs(p[0] - q[0]) || 0.1, h: Math.abs(p[1] - q[1]) || 0.1 };
  }));
  const texts = G.labels.map((l) => { const w = l.text.length * 6; return { x: l.anchor === "middle" ? l.x - w / 2 : l.x, y: l.y - 9, w, h: 11, t: l.text }; });
  for (const b of G.boxes) {
    for (const s of segs) assert.ok(!overlap(s, b), at + ": a line runs through " + b.t);
    for (const t of texts) assert.ok(!overlap(t, b), at + ": '" + t.t + "' is on " + b.t);
  }
  for (const t of texts) for (const s of segs) assert.ok(!overlap(t, s), at + ": a line runs through '" + t.t + "'");
  return G;
}
const many = { HUB: { name: "Hub", layer: "chips" } }, links = [];
for (let i = 0; i < 12; i++) for (const k of ["S", "C", "R", "P", "I"]) many[k + i] = { name: "Company number " + k + i, layer: "chips" };
const link = (from, to, kind, i) => links.push({ from, to, kind, status: i % 3 ? "confirmed" : "guess" });
for (const [s, c, o] of [[0, 0, 0], [1, 5, 3], [3, 0, 1], [5, 5, 0], [6, 1, 7], [11, 5, 5], [12, 12, 12]]) {
  links.length = 0;
  for (let i = 0; i < s; i++) link("S" + i, "HUB", "supplies", i);
  for (let i = 0; i < c; i++) { link("HUB", "C" + i, "supplies", i); if (i % 2) { link("C" + i, "S0", "supplies", i); link("C" + i, "S1", "supplies", i); } }
  for (let i = 0; i < o; i++) { link("HUB", "R" + i, "competes", i); link("HUB", "P" + i, "partner", i); link("HUB", "I" + i, "invests", i); }
  for (const width of [280, 335, 460, 640, 798, 1100, 1500]) {
    const G = checkGraph("HUB", many, links, width);
    assert.strictEqual(G.boxes.filter((b) => b.kind === "supplier").length, s);
    assert.strictEqual(G.boxes.filter((b) => b.kind === "customer").length, c);
    assert.strictEqual(G.boxes.filter((b) => b.kind === "hub").length, 1);
    // "Confirmed only" drops the guesses and moves nothing that stays.
    const only = companyGraph("HUB", many, links, width, true), key = (b) => [b.t, b.kind, b.x, b.y, b.w, b.h].join("|");
    const kept = G.boxes.filter((b) => !b.guess).map(key);
    assert.deepStrictEqual(only.boxes.map(key), kept);
    assert.strictEqual(only.height, G.height);
    assert.ok(only.lines.every((l) => !l.guess) && only.lines.length <= G.lines.length);
    assert.strictEqual(only.labels[0].text, "Suppliers (" + only.boxes.filter((b) => b.kind === "supplier").length + ")");
  }
}
// Suppliers sit above the company, customers below it.
const small = checkGraph("ACME", ents, rel.filter((r) => r.from !== "XEN"), 800), boxOf = (k) => small.boxes.find((b) => b.kind === k);
assert.ok(boxOf("supplier").y < boxOf("hub").y && boxOf("hub").y < boxOf("customer").y);

assert.deepStrictEqual(counts(rel), { confirmed: 4, guess: 5 });
const q = scenarioQuestion("Acme Chips", "ACME", "down");
assert.ok(q.startsWith("Scenariusz: Acme Chips (ACME) rozczarowuje") && q.includes("zgadywanie"));
assert.ok(scenarioQuestion("ACME", "ACME", "up").startsWith("Scenariusz: ACME wypada wyraźnie lepiej"));

console.log("test_chain.js: ok");
