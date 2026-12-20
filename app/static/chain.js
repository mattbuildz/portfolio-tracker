"use strict";

/* Supply chain: a map of who sells to whom among your companies, from
   GET /api/chain (app/chain.py). Every relation carries a status, "confirmed"
   with named sources or "guess" with a reason, and the page shows it on every
   line. Nothing here fetches or edits: the file is collected elsewhere.

   The top half is pure (layout, grouping, the questions put to the Analyst)
   and is what scripts/test_chain.js checks. The bottom half touches the page.
   Loaded after app.js (TABS, showTab, api, $, esc). */

(function () {
  /* ---------- pure ---------- */

  const NODE_W = 112, NODE_H = 28, COL_GAP = 74, ROW_GAP = 10, PAD = 20, HEAD = 34;

  /* Columns follow the layers, upstream to downstream; a layer with no company is
     left out, and companies without a layer go in a last column. Inside a column
     your own companies come first. */
  function layout(entities, layers) {
    const order = layers.map((l) => l.id).concat([""]);
    const names = Object.fromEntries(layers.map((l) => [l.id, l.name]).concat([["", "Other"]]));
    const cols = [];
    for (const id of order) {
      const tickers = Object.keys(entities).filter((t) => (entities[t].layer || "") === id)
        .sort((a, b) => (entities[b].in_app ? 1 : 0) - (entities[a].in_app ? 1 : 0) || a.localeCompare(b));
      if (tickers.length) cols.push({ id, name: names[id], tickers });
    }
    const pos = {};
    cols.forEach((c, ci) => c.tickers.forEach((t, ri) => {
      pos[t] = { col: ci, x: PAD + ci * (NODE_W + COL_GAP), y: PAD + HEAD + ri * (NODE_H + ROW_GAP) };
    }));
    const rows = Math.max(1, ...cols.map((c) => c.tickers.length));
    return { cols, pos, width: PAD * 2 + cols.length * NODE_W + Math.max(0, cols.length - 1) * COL_GAP,
      height: PAD * 2 + HEAD + rows * (NODE_H + ROW_GAP) - ROW_GAP };
  }

  /* An SVG path between two nodes. Forward edges leave the right side and arrive
     on the left; an edge inside one column, or going back, loops out to the side. */
  function edgePath(a, b) {
    const ay = a.y + NODE_H / 2, by = b.y + NODE_H / 2;
    if (a.col < b.col) {
      const x1 = a.x + NODE_W, x2 = b.x, dx = Math.max(30, (x2 - x1) / 2);
      return "M" + x1 + " " + ay + " C" + (x1 + dx) + " " + ay + " " + (x2 - dx) + " " + by + " " + x2 + " " + by;
    }
    if (a.col > b.col) {
      const x1 = a.x, x2 = b.x + NODE_W, dx = Math.max(30, (x1 - x2) / 2);
      return "M" + x1 + " " + ay + " C" + (x1 - dx) + " " + ay + " " + (x2 + dx) + " " + by + " " + x2 + " " + by;
    }
    const x = a.x + NODE_W, bulge = 34 + Math.min(40, Math.abs(by - ay) / 6);
    return "M" + x + " " + ay + " C" + (x + bulge) + " " + ay + " " + (x + bulge) + " " + by + " " + x + " " + by;
  }

  /* What one company has to do with the rest, in the order a reader wants it. */
  function groupFor(ticker, relations) {
    const g = { suppliers: [], customers: [], competitors: [], partners: [], stakes: [], holders: [] };
    for (const r of relations) {
      const out = r.from === ticker, inn = r.to === ticker;
      if (!out && !inn) continue;
      const other = out ? r.to : r.from;
      const item = Object.assign({ other }, r);
      if (r.kind === "supplies") (out ? g.customers : g.suppliers).push(item);
      else if (r.kind === "competes") g.competitors.push(item);
      else if (r.kind === "partner") g.partners.push(item);
      else if (r.kind === "invests") (out ? g.stakes : g.holders).push(item);
    }
    const byStatus = (a, b) => (a.status === "confirmed" ? 0 : 1) - (b.status === "confirmed" ? 0 : 1) || a.other.localeCompare(b.other);
    for (const k of Object.keys(g)) g[k].sort(byStatus);
    return g;
  }

  const KIND_TEXT = { supplies: "supplies", competes: "competes with", partner: "partners with", invests: "holds a stake in" };

  /* The questions the buttons put in the chat box. The Analyst answers in Polish. */
  function scenarioQuestion(name, ticker, direction) {
    const who = name && name !== ticker ? name + " (" + ticker + ")" : ticker;
    const what = direction === "up" ? "wypada wyraźnie lepiej od oczekiwań w następnym raporcie" : "rozczarowuje w następnym raporcie";
    return "Scenariusz: " + who + " " + what + ". Kto z moich spółek zyska, a kto straci? " +
      "Użyj mapy łańcucha dostaw i przy każdej relacji napisz, czy jest potwierdzona, czy to zgadywanie.";
  }

  function counts(relations) {
    const c = { confirmed: 0, guess: 0 };
    for (const r of relations) c[r.status === "confirmed" ? "confirmed" : "guess"]++;
    return c;
  }

  const api_ = { layout, edgePath, groupFor, scenarioQuestion, counts, KIND_TEXT };
  if (typeof module !== "undefined" && module.exports) module.exports = api_;
  if (typeof document === "undefined" || !document.getElementById("panel-chain")) return;

  /* ---------- the page ---------- */

  const S = { data: null, view: "map", confirmedOnly: false, selected: "", filter: "", error: "", loading: false };
  const panel = $("panel-chain");
  TABS.push("chain");
  $("tab-chain").addEventListener("click", () => showTab("chain"));
  new MutationObserver(() => { if (!panel.hidden) onShow(); }).observe(panel, { attributes: true, attributeFilter: ["hidden"] });

  const KIND_COLOR = { supplies: "var(--blue)", invests: "var(--amber)", competes: "var(--red)", partner: "var(--purple)" };
  const visible = () => (S.data ? S.data.relations.filter((r) => !S.confirmedOnly || r.status === "confirmed") : []);
  const nameOf = (t) => (S.data.entities[t] && S.data.entities[t].name) || t;

  async function onShow() {
    if (S.loading) return;
    S.loading = true;
    try { S.data = await api("/api/chain"); S.error = ""; }
    catch (err) { S.error = err.message || "The map could not be loaded."; }
    S.loading = false;
    if (S.data && S.selected && !S.data.entities[S.selected]) S.selected = "";
    draw();
  }

  const chip = (status) => '<span class="ch-chip ' + (status === "confirmed" ? "ok" : "guess") + '">' + (status === "confirmed" ? "Confirmed" : "Guess") + "</span>";
  const safeUrl = (u) => (/^https?:\/\//.test(u || "") ? u : "");

  function sourceLine(s) {
    const label = esc([s.title || s.publisher || s.url, s.publisher && s.title ? s.publisher : "", s.date].filter(Boolean).join(" \u00b7 "));
    const u = safeUrl(s.url);
    return '<li>' + (u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + label + "</a>" : label) +
      (s.quote ? '<div class="ch-quote">\u201c' + esc(s.quote) + "\u201d</div>" : "") + "</li>";
  }

  function relBlock(r, ticker) {
    const out = r.from === ticker;
    const note = r.status === "guess" && r.note ? '<div class="ch-note">Why a guess: ' + esc(r.note) + "</div>" : "";
    const src = r.sources.length ? '<ul class="ch-src">' + r.sources.map(sourceLine).join("") + "</ul>" : "";
    return '<div class="ch-rel"><div class="ch-rel-top"><button type="button" class="ch-link" data-t="' + esc(r.other) + '">' + esc(nameOf(r.other)) +
      ' <span class="ch-tk">' + esc(r.other) + "</span></button>" + chip(r.status) + "</div>" +
      '<div class="ch-what">' + esc(r.what) + "</div>" + note + src + "</div>";
  }

  function detail() {
    const d = S.data, t = S.selected;
    if (!t) {
      const c = counts(d.relations);
      return '<div class="ch-hint"><h3>Pick a company</h3><p>Click a box on the map to see who supplies it, who buys from it, who competes with it, and where each claim comes from.</p>' +
        '<p><span class="ch-chip ok">Confirmed</span> a named source says so, with a link.<br><span class="ch-chip guess">Guess</span> an inference; the reason is written next to it.</p>' +
        "<p class=\"ch-faint\">" + c.confirmed + " confirmed \u00b7 " + c.guess + " guesses" + (d.updated ? " \u00b7 collected " + esc(d.updated) : "") + "</p></div>";
    }
    const e = d.entities[t], g = groupFor(t, d.relations.filter((r) => !S.confirmedOnly || r.status === "confirmed"));
    const sections = [["suppliers", "Supplied by"], ["customers", "Sells to"], ["competitors", "Competes with"], ["partners", "Partners"], ["stakes", "Holds a stake in"], ["holders", "Held in part by"]]
      .filter(([k]) => g[k].length)
      .map(([k, title]) => '<h4>' + title + ' <span class="ch-faint">' + g[k].length + "</span></h4>" + g[k].map((r) => relBlock(r, t)).join("")).join("");
    return '<div class="ch-sel"><div class="ch-sel-head"><div><div class="ch-sel-name">' + esc(e.name) + '</div><div class="ch-faint">' + esc(t) +
      (e.in_app ? " \u00b7 in your app" : " \u00b7 not in your app") + "</div></div></div>" +
      '<div class="ch-ask"><button type="button" class="btn" data-ask="down">If it disappoints\u2026</button><button type="button" class="btn" data-ask="up">If it surprises\u2026</button></div>' +
      '<p class="ch-faint ch-ask-note">Fills the Analyst\u2019s text box; you press send.</p>' +
      (sections || '<p class="ch-faint">No relations recorded for this company' + (S.confirmedOnly ? " that are confirmed" : "") + ".</p>") + "</div>";
  }

  function mapSvg() {
    const d = S.data, L = layout(d.entities, d.layers), rel = visible();
    const sel = S.selected;
    const touch = (r) => sel && (r.from === sel || r.to === sel);
    const edges = rel.filter((r) => (r.kind === "supplies" || r.kind === "invests") || touch(r)).map((r) => {
      const a = L.pos[r.from], b = L.pos[r.to];
      if (!a || !b) return "";
      const on = touch(r), dim = sel && !on;
      return '<path class="ch-edge' + (r.status === "guess" ? " guess" : "") + (on ? " on" : "") + (dim ? " dim" : "") + '" d="' + edgePath(a, b) +
        '" style="stroke:' + KIND_COLOR[r.kind] + '"><title>' + esc(r.from + " " + KIND_TEXT[r.kind] + " " + r.to + " (" + r.status + ")") + "</title></path>";
    }).join("");
    const heads = L.cols.map((c, ci) => '<text class="ch-colhead" x="' + (PAD + ci * (NODE_W + COL_GAP)) + '" y="' + (PAD + 12) + '">' + esc(c.name) + "</text>").join("");
    const linked = new Set();
    if (sel) rel.forEach((r) => { if (touch(r)) { linked.add(r.from); linked.add(r.to); } });
    const nodes = Object.keys(L.pos).map((t) => {
      const p = L.pos[t], e = d.entities[t];
      const cls = "ch-node" + (e.in_app ? " mine" : "") + (t === sel ? " sel" : "") + (sel && t !== sel && !linked.has(t) ? " dim" : "");
      return '<g class="' + cls + '" data-t="' + esc(t) + '" tabindex="0" role="button" aria-label="' + esc(e.name) + '"><title>' + esc(e.name) + "</title>" +
        '<rect x="' + p.x + '" y="' + p.y + '" width="' + NODE_W + '" height="' + NODE_H + '" rx="6"/>' +
        '<text x="' + (p.x + NODE_W / 2) + '" y="' + (p.y + NODE_H / 2 + 4) + '" text-anchor="middle">' + esc(t.length > 9 ? t.slice(0, 8) + "\u2026" : t) + "</text></g>";
    }).join("");
    return '<div class="ch-scroll"><svg class="ch-svg" viewBox="0 0 ' + L.width + " " + L.height + '" width="' + L.width + '" height="' + L.height +
      '" role="group" aria-label="Supply chain map">' + heads + edges + nodes + "</svg></div>" +
      '<div class="ch-legend"><span><i style="background:var(--blue)"></i>supplies</span><span><i style="background:var(--amber)"></i>stake</span>' +
      (sel ? '<span><i style="background:var(--red)"></i>competes</span><span><i style="background:var(--purple)"></i>partners</span>' : "") +
      '<span><i class="dash"></i>dashed = guess</span><span><i class="box"></i>outlined = in your app</span></div>';
  }

  function tableHtml() {
    const d = S.data, q = S.filter.trim().toLowerCase();
    const rows = visible().filter((r) => !q || (r.from + " " + r.to + " " + nameOf(r.from) + " " + nameOf(r.to) + " " + r.what).toLowerCase().includes(q))
      .sort((a, b) => (a.status === "confirmed" ? 0 : 1) - (b.status === "confirmed" ? 0 : 1) || a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
    const body = rows.map((r) => {
      const first = r.sources.find((s) => safeUrl(s.url));
      const src = first ? '<a href="' + esc(first.url) + '" target="_blank" rel="noopener noreferrer">' + esc(first.publisher || first.title || "source") + "</a>" +
        (r.sources.length > 1 ? ' <span class="ch-faint">+' + (r.sources.length - 1) + "</span>" : "") : '<span class="ch-faint">' + esc(r.note || "\u2014") + "</span>";
      return "<tr><td><button type=\"button\" class=\"ch-link\" data-t=\"" + esc(r.from) + "\">" + esc(r.from) + "</button></td><td>" + esc(KIND_TEXT[r.kind]) +
        '</td><td><button type="button" class="ch-link" data-t="' + esc(r.to) + '">' + esc(r.to) + "</button></td><td>" + esc(r.what) + "</td><td>" + chip(r.status) + "</td><td>" + src + "</td></tr>";
    }).join("");
    return '<div class="ch-tablewrap"><table class="ch-table"><thead><tr><th>From</th><th>Relation</th><th>To</th><th>What</th><th>Status</th><th>Source</th></tr></thead><tbody>' +
      (body || '<tr><td colspan="6" class="ch-faint">Nothing matches.</td></tr>') + "</tbody></table></div>";
  }

  function draw() {
    if (S.error && !S.data) { panel.innerHTML = '<section class="card ch-card"><p class="ch-msg">' + esc(S.error) + "</p></section>"; return; }
    const d = S.data;
    if (!d) { panel.innerHTML = '<section class="card ch-card"><p class="ch-msg">Loading the map\u2026</p></section>'; return; }
    const c = counts(d.relations);
    const problems = d.problems && d.problems.length
      ? '<div class="ch-problems"><b>' + d.problems.length + " line" + (d.problems.length === 1 ? "" : "s") + " in the file were skipped:</b> " + esc(d.problems.slice(0, 3).join("; ")) + (d.problems.length > 3 ? "\u2026" : "") + "</div>" : "";
    const head = '<section class="card ch-card"><div class="ch-top"><div><h2 class="ch-title">Supply chain</h2>' +
      '<div class="ch-sub">Who sells to whom, between your companies and the ones around them. ' + c.confirmed + " confirmed \u00b7 " + c.guess + " guesses" +
      (d.updated ? " \u00b7 collected " + esc(d.updated) : "") + "</div></div>" +
      '<div class="ch-controls"><div class="ch-seg" role="group" aria-label="View">' +
      [["map", "Map"], ["table", "Relations"]].map(([k, l]) => '<button type="button" data-view="' + k + '" aria-pressed="' + (S.view === k) + '">' + l + "</button>").join("") + "</div>" +
      '<label class="ch-check"><input type="checkbox" id="ch-conf"' + (S.confirmedOnly ? " checked" : "") + "> Confirmed only</label>" +
      (S.view === "table" ? '<input type="search" id="ch-filter" class="ch-filter" placeholder="Filter relations" value="' + esc(S.filter) + '">' : "") + "</div></div>" + problems + "</section>";
    if (!d.relations.length) {
      panel.innerHTML = head + '<section class="card ch-card"><p class="ch-msg"><b>No relations yet.</b> The map is read from <code>data/chain/relations.json</code>, which is collected from public sources ' +
        "with a link for every confirmed claim. Ask Claude Code to build or refresh it; the Analyst only reads.</p></section>";
    } else {
      panel.innerHTML = head + '<div class="ch-body ' + S.view + '"><section class="card ch-card ch-main">' + (S.view === "map" ? mapSvg() : tableHtml()) + "</section>" +
        '<aside class="card ch-card ch-side" id="ch-side">' + detail() + "</aside></div>";
    }
    wire();
  }

  function pick(t) { S.selected = t; draw(); const side = $("ch-side"); if (side && window.innerWidth < 1100) side.scrollIntoView({ block: "nearest" }); }

  function wire() {
    panel.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => { S.view = b.dataset.view; draw(); }));
    const conf = $("ch-conf"); if (conf) conf.addEventListener("change", () => { S.confirmedOnly = conf.checked; draw(); });
    const flt = $("ch-filter"); if (flt) flt.addEventListener("input", () => {
      S.filter = flt.value; const pos = flt.selectionStart; draw(); const n = $("ch-filter"); if (n) { n.focus(); n.setSelectionRange(pos, pos); }
    });
    panel.querySelectorAll(".ch-node").forEach((n) => {
      n.addEventListener("click", () => pick(n.dataset.t === S.selected ? "" : n.dataset.t));
      n.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(n.dataset.t); } });
    });
    panel.querySelectorAll(".ch-link").forEach((b) => b.addEventListener("click", () => pick(b.dataset.t)));
    panel.querySelectorAll("[data-ask]").forEach((b) => b.addEventListener("click", () => {
      const q = scenarioQuestion(nameOf(S.selected), S.selected, b.dataset.ask);
      if (typeof window.analystAsk === "function") window.analystAsk(q);
    }));
  }
})();
