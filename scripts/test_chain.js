// Checks for the pure half of app/static/chain.js. Run: node scripts/test_chain.js
"use strict";
const assert = require("assert");
const path = require("path");
const { chainMap, findCompanies, groups, effects, word, reason, summary, sureText, routes, examples, reach, scenarioQuestion, layWhole, layCompany, layEvent, EVENTS } =
  require(path.join(__dirname, "..", "app", "static", "chain.js"));

const layers = [{ id: "foundry", name: "Foundry" }, { id: "chips", name: "Chips" }, { id: "power", name: "Power" }, { id: "cloud", name: "Cloud" }];
const link = (from, to, kind, status, short) => ({ from, to, kind: kind || "supplies", status: status || "confirmed", short: short || "", what: from + " and " + to, note: "", sources: [] });
const map = (entities, relations) => chainMap({ entities, layers, relations });
const tk = (l) => l.map((x) => x.o);

/* ---- names, stages, the first company ---- */
const ents = {
  MILL: { name: "Mill", layer: "foundry" }, RIVAL: { name: "Rival", layer: "chips" }, CHIP: { name: "Chip", layer: "chips", in_app: true },
  BOX: { name: "Box", layer: "cloud", in_app: true }, CLOUD: { name: "Cloud", layer: "cloud" }, LAB: { name: "Lab", layer: "cloud", in_app: true }, ALONE: { name: "Alone", layer: "" },
};
const rel = [
  link("MILL", "CHIP", "supplies", "confirmed", "Wafers"), link("CHIP", "BOX", "supplies", "guess", "Chips"), link("CHIP", "CLOUD", "supplies", "confirmed", "Chips"),
  link("BOX", "CLOUD", "supplies", "confirmed", "Servers"), link("CLOUD", "LAB", "supplies", "confirmed", "Compute"), link("BOX", "LAB"),
  link("CHIP", "RIVAL", "competes"), link("CHIP", "LAB", "invests"), link("CLOUD", "CHIP", "partner"),
];
const K = map(ents, rel), R = K.rels();
// Stages follow the layers, empty ones vanish, your own companies lead; no known stage goes apart.
assert.deepStrictEqual(K.layers.map((l) => [l.name, l.t]), [["Foundry", ["MILL"]], ["Chips", ["CHIP", "RIVAL"]], ["Cloud", ["BOX", "LAB", "CLOUD"]]]);
assert.deepStrictEqual(K.noLayer, ["ALONE"]);
assert.deepStrictEqual(map({ A: { name: "A", layer: "unheard-of" } }, []).noLayer, ["A"]);
const named = map({ A: { name: "Advanced Micro Devices" }, B: { name: "Nebius" }, C: { name: "Micron Technology", short: "Micron" } }, []);
assert.deepStrictEqual(["A", "B", "C", "D"].map(named.nm), ["A", "Nebius", "Micron", "D"]);
// The screen opens on your best-connected company; without one of yours, on the best-connected one.
assert.strictEqual(K.first, "CHIP");
assert.strictEqual(map({ BOLT: {}, ZED: {} }, [link("BOLT", "ZED")]).first, "BOLT");
assert.strictEqual(map({}, []).first, "");
// "Confirmed only" leaves the guesses out.
K.conf = true; assert.strictEqual(K.rels().length, 8); K.conf = false;

/* ---- the search: ticker or name, the closest first, yours ahead; nothing typed lists all ---- */
assert.deepStrictEqual(findCompanies(K, ""), ["BOX", "CHIP", "LAB", "ALONE", "CLOUD", "MILL", "RIVAL"]);
const firms = map({ MU: { name: "Micron Technology", in_app: true }, MSFT: { name: "Microsoft", in_app: true }, MCHP: { name: "Microchip" }, TSM: { name: "Taiwan Semiconductor", short: "TSMC" } }, []);
assert.deepStrictEqual([" MICRO ", "micros", "mu", "tsmc", "semi", "xyz"].map((q) => findCompanies(firms, q)), [["MU", "MSFT", "MCHP"], ["MSFT"], ["MU"], ["TSM"], ["TSM"], []]);

/* ---- four groups; confirmed first; the wording says who invests in whom ---- */
const g = groups("CHIP", R, K);
assert.deepStrictEqual([g.sup, g.cus, g.riv, g.tie].map(tk), [["MILL"], ["CLOUD", "BOX"], ["RIVAL"], ["LAB", "CLOUD"]]);
assert.strictEqual(g.tie[0].tag, "Chip invests in it");
assert.strictEqual(groups("LAB", R, K).tie[0].tag, "invests in Lab");     // read as "Chip: invests in Lab"
assert.deepStrictEqual(Object.values(groups("ALONE", R, K)).flat(), []);

/* ---- effects: each company once, at its nearest step ---- */
const stop = effects("CHIP", "stop", R, 2, K), of = (l, t) => l.find((e) => e.o === t);
assert.deepStrictEqual(stop.map((e) => [e.o, e.step, e.role, e.guess]), [["CLOUD", 1, "cus", false], ["RIVAL", 1, "riv", false], ["BOX", 1, "cus", true], ["LAB", 2, "cus", false]]);
assert.deepStrictEqual(of(stop, "LAB").vias, ["BOX", "CLOUD"]);
assert.deepStrictEqual(of(stop, "LAB").path.map((r) => r.from), ["CHIP", "CLOUD"]);        // the way without a guess is the one shown
assert.strictEqual(of(effects("CHIP", "stop", R.filter((r) => r.from !== "CLOUD"), 2, K), "LAB").guess, true);
const less = effects("CLOUD", "less", R, 2, K);
assert.deepStrictEqual(less.map((e) => [e.o, e.step, e.sign]), [["BOX", 1, -1], ["CHIP", 1, -1], ["MILL", 2, -1]]);
// Good or bad news also touches rivals, partners and owners; only the owner has a sure direction.
const beat = effects("LAB", "beat", R, 1, K), miss = effects("CHIP", "miss", R, 1, K);
assert.deepStrictEqual([of(beat, "CHIP").role, of(beat, "CHIP").sign, word(of(beat, "CHIP"), "beat")], ["own", 1, "its stake gains"]);
assert.deepStrictEqual([of(miss, "RIVAL").sign, of(miss, "CLOUD").sign, of(miss, "MILL").sign], [0, 0, -1]);
assert.deepStrictEqual([effects("ALONE", "miss", R, 2, K), effects("CHIP", "", R, 2, K)], [[], []]);
assert.ok(effects("CHIP", "stop", R.concat({ ...link("LAB", "MILL"), i: 99 }, { ...link("LAB", "CHIP"), i: 98 }), 9, K).every((e) => e.o !== "CHIP"));   // deliveries in a circle end
assert.strictEqual(reason(of(stop, "LAB"), "CHIP", "stop", K), "Lab buys from Cloud (Compute), which buys from Chip.");
assert.strictEqual(summary("CHIP", "stop", stop, K), "If Chip cannot deliver, 2 customers wait for goods first, 1 more follows further along and 1 rival may take its buyers.");
assert.strictEqual(summary("CLOUD", "less", less, K), "If Cloud spends less, 2 suppliers get fewer orders first and 1 more follows further along.");
assert.strictEqual(summary("ALONE", "less", [], K), "If Alone spends less, no supplier on the map feels it.");
assert.strictEqual(sureText(stop, K), "3 of 4 rest on confirmed relations only; the way to the other 1 holds a guess. In your app: Box and Lab.");
assert.strictEqual(sureText([], K), "");

/* ---- the shortest ways only, never through a rivalry, the delivery ahead of a stake ---- */
const way = (a, b, r) => routes(a, b, r || R).map((p) => p.map((s) => s.t).join(">"));
assert.deepStrictEqual(way("MILL", "LAB"), ["MILL>CHIP>LAB"]);
assert.deepStrictEqual(way("MILL", "LAB", R.filter((r) => r.kind === "supplies")).sort(), ["MILL>CHIP>BOX>LAB", "MILL>CHIP>CLOUD>LAB"]);
assert.deepStrictEqual([way("CHIP", "RIVAL"), way("CHIP", "CHIP")], [[], []]);
assert.strictEqual(routes("CHIP", "CLOUD", R)[0][1].r.kind, "supplies");
assert.deepStrictEqual([examples(["MILL", "LAB", "CHIP"], R), examples([], R)], [[["MILL", "LAB"]], []]);

// The whole way up and down, and it ends when deliveries go in a circle.
assert.deepStrictEqual([...reach("CLOUD", R, true)].sort(), ["BOX", "CHIP", "MILL"]);
assert.deepStrictEqual([...reach("CLOUD", R, false)], ["LAB"]);
assert.strictEqual(reach("CHIP", R.concat(link("LAB", "MILL")), false).size, 4);

/* ---- the layouts. Whatever the width and however many neighbours: every company has one
   box, no box on another box or on a heading, nothing past the edges. ---- */
const tw = (s) => s.length * 7;
const overlap = (a, b) => a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;
function check(T, M, w, at) {
  assert.deepStrictEqual(Object.keys(T.n).sort(), M.names.slice().sort(), at + ": a company is missing");
  const flat = T.tx.filter((t) => !/ch-lab/.test(t.c)).map((t) => ({ x: t.x, y: t.y, w: t.w, h: t.h2 || 14, t: t.h }));
  const boxes = Object.entries(T.n).map(([t, b]) => ({ ...b, t })).concat(flat);
  boxes.forEach((a, i) => {
    assert.ok(a.x >= -0.01 && a.x + a.w <= w + 0.01 && a.y >= -0.01 && a.y + a.h <= T.H + 0.01, at + ": outside: " + a.t);
    boxes.slice(i + 1).forEach((b) => assert.ok(!overlap(a, b), at + ": " + a.t + " on " + b.t));
  });
  for (const [id, p] of Object.entries(T.l)) assert.ok(p.length % 6 === 2 && p.every(Number.isFinite), at + ": line " + id);
}
const many = { HUB: { name: "Hub", layer: "chips" }, FAR: { name: "Far", layer: "" } };
for (let i = 0; i < 12; i++) for (const k of ["S", "C", "R", "P", "I"]) many[k + i] = { name: "Company " + k + i, layer: layers[i % 4].id, in_app: i % 5 === 0 };
for (const [s, c, o] of [[0, 0, 0], [1, 5, 3], [3, 0, 1], [5, 5, 0], [6, 1, 7], [11, 5, 5], [12, 12, 12]]) {
  const r = [], put = (a, b, kind, i) => r.push(link(a, b, kind, i % 3 ? "confirmed" : "guess", "Goods"));
  for (let i = 0; i < s; i++) { put("S" + i, "HUB", "supplies", i); put("R" + i, "S" + i, "supplies", i); }
  for (let i = 0; i < c; i++) { put("HUB", "C" + i, "supplies", i); put("C" + i, "P" + i, "supplies", i); }
  for (let i = 0; i < o; i++) { put("HUB", "R" + i, "competes", i); put("HUB", "P" + i, "partner", i); put("I" + i, "HUB", "invests", i); }
  if (s && c) { put("HUB", "S0", "supplies", 1); put("HUB", "S0", "invests", 1); }                         // a supplier that is also a customer and part-owned
  const M = map(many, r);
  for (const conf of [false, true]) for (const w of [300, 350, 460, 640, 762, 890, 1000, 1256, 1700]) {
    const at = [s, c, o, conf ? "confirmed" : "all", w].join("/");
    M.conf = conf;
    check(layWhole(M, "HUB", w), M, w, "whole " + at);
    const T = layCompany(M, "HUB", w, tw);
    check(T, M, w, "company " + at);
    for (const x of groups("HUB", M.rels(), M).sup) assert.ok(T.n[x.o].x + T.n[x.o].w <= T.n.HUB.x, at + ": a supplier is not on the left");
    for (const [ev] of EVENTS) check(layEvent(M, "HUB", w, tw, ev), M, w, ev + " " + at);
  }
}
// A supplier that also buys keeps its one box on the left and a stand-in on the right; ties to one company share a box.
const both = map(ents, [link("MILL", "CHIP"), link("CHIP", "MILL"), link("CHIP", "LAB", "invests"), link("CHIP", "LAB", "partner")]), two = layCompany(both, "CHIP", 1200, tw);
assert.deepStrictEqual([two.n.MILL.x, two.tx.filter((t) => /ch-twin/.test(t.c)).length], [0, 1]);
assert.strictEqual(two.sub.LAB, "Chip invests in it, partner");
// Names from the file never become markup.
const evil = map({ A: { name: "<b>A", layer: "chips" }, B: { name: "B" } }, [link("A", "B", "supplies", "confirmed", "<i>x")]);
for (const T of [layWhole(evil, "A", 1200), layCompany(evil, "A", 1200, tw), layEvent(evil, "A", 1200, tw, "stop")]) assert.ok(!T.tx.some((t) => /<b>A|<i>x/.test(t.h)));

const q = scenarioQuestion("Acme Chips", "ACME", "down");
assert.ok(q.startsWith("Scenariusz: Acme Chips (ACME) rozczarowuje") && q.includes("zgadywanie"));
assert.ok(scenarioQuestion("ACME", "ACME", "up").startsWith("Scenariusz: ACME wypada wyraźnie lepiej"));

console.log("test_chain.js: ok");
