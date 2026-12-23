"use strict";

/* Supply chain: who sells to whom around your companies, from GET /api/chain
   (app/chain.py). Three views share one selected company: Company (it in the
   middle, suppliers above, customers below), Whole chain (every company in rows,
   upstream to downstream) and Relations (the table). Every relation carries a
   status, "confirmed" with named sources or "guess" with a reason, and every view
   shows it. Nothing here fetches or edits: the file is collected elsewhere.

   Each view also comes in numbered versions (chain-designs.js), picked by the switch
   in the header; "Old" is the drawing in this file.

   The top half is pure (layout, grouping, the questions put to the Analyst)
   and is what scripts/test_chain.js checks. The bottom half touches the page.
   Loaded after app.js (TABS, showTab, api, $, esc). */

(function () {
  /* ---------- pure ---------- */

  const GAP = 10, NODE_H = 44, NODE_MIN = 140, ROW_GAP = 8, HUB_W = 180, HUB_H = 62, CHIP_H = 21, NEXT_H = 25;

  /* The rows of the whole-chain view follow the layers, upstream to downstream; a
     layer with no company is left out, and companies without a layer go last.
     Inside a row your own companies come first. */
  function layerRows(entities, layers) {
    return layers.concat([{ id: "", name: "Other" }]).map((l) => ({
      id: l.id, name: l.name,
      tickers: Object.keys(entities).filter((t) => (entities[t].layer || "") === l.id)
        .sort((a, b) => (entities[b].in_app ? 1 : 0) - (entities[a].in_app ? 1 : 0) || a.localeCompare(b)),
    })).filter((r) => r.tickers.length);
  }

  /* A name for a small box: the short one from the file, else the full one when it fits, else the ticker. */
  const shortName = (entities, t) => {
    const e = entities[t] || {};
    return e.short || (e.name && e.name.length <= 14 ? e.name : t);
  };
  /* SVG text does not wrap or clip, so a label is cut to the width it has. */
  const fit = (text, width, perChar) => {
    const max = Math.max(3, Math.floor(width / perChar));
    return text.length > max ? text.slice(0, max - 1).trimEnd() + "\u2026" : text;
  };

  /* The graph of one company, as plain numbers: boxes, lines, arrowheads and
     labels. A line never passes behind a box: when a group fits in one row each
     box gets its own line, otherwise one line stands for the whole group.
     `confirmedOnly` leaves the guesses out of the picture but keeps their room, so
     what stays does not move. */
  function companyGraph(ticker, entities, relations, width, confirmedOnly) {
    const W = Math.max(280, Math.floor(width)), cx = W / 2;
    const per = Math.max(1, Math.min(5, Math.floor((W + GAP) / (NODE_MIN + GAP))));
    const w = (W - (per - 1) * GAP) / per;
    const g = groupFor(ticker, relations);
    const boxes = [], lines = [], heads = [], labels = [];
    const keep = (x) => !confirmedOnly || !x.guess;                    // a box or a line
    const shown = (items) => items.filter((r) => !confirmedOnly || r.status === "confirmed");
    const label = (x, y, text, cls, anchor) => labels.push({ x, y, text, cls: cls || "head", anchor: anchor || "start" });
    const line = (pts, kind, guess) => lines.push({ pts, kind, guess: !!guess });
    const place = (items, y, kind) => {
      items.forEach((r, i) => {
        const row = Math.floor(i / per), inRow = Math.min(per, items.length - row * per);
        const x0 = cx - (inRow * w + (inRow - 1) * GAP) / 2;
        boxes.push({ t: r.other, kind, x: x0 + (i % per) * (w + GAP), y: y + row * (NODE_H + ROW_GAP), w, h: NODE_H,
          sub: r.short || "", guess: r.status === "guess" });
      });
      const rows = Math.ceil(items.length / per);
      return y + rows * NODE_H + (rows - 1) * ROW_GAP;
    };
    /* Small boxes that wrap: rivals, partners, stakes. Returns where they end. */
    const chips = (x0, room, y, groups) => {
      let bottom = 0;
      for (const [title, items, kind] of groups) {
        if (!items.length) continue;
        if (shown(items).length) label(x0, y, title, "side");
        let x = x0;
        y += 6;
        for (const r of items) {
          const cw = Math.min(room, Math.ceil(shortName(entities, r.other).length * 6.9) + 14);
          if (x > x0 && x + cw > x0 + room) { x = x0; y += CHIP_H + 4; }
          boxes.push({ t: r.other, kind, x, y, w: cw, h: CHIP_H, guess: r.status === "guess" });
          x += cw + 5;
        }
        bottom = y + CHIP_H;
        y = bottom + 17;
      }
      return bottom;
    };

    // Suppliers, above.
    label(0, 14, "Suppliers (" + shown(g.suppliers).length + ")");
    let hubY;
    if (g.suppliers.length) {
      const bottom = place(g.suppliers, 24, "supplier");
      hubY = bottom + (g.suppliers.length > 1 ? 60 : 46);
      if (g.suppliers.length <= per) {
        for (const b of boxes) line([[b.x + w / 2, bottom], [b.x + w / 2, bottom + 20], [cx, bottom + 20], [cx, hubY - 7]], "supplier", b.guess);
      } else if (shown(g.suppliers).length) {
        line([[0, bottom + 8], [W, bottom + 8]], "supplier");
        line([[cx, bottom + 8], [cx, hubY - 7]], "supplier");
      }
      if (shown(g.suppliers).length) heads.push({ x: cx, y: hubY, kind: "supplier" });
      else label(0, 33, "None confirmed", "faint");
    } else {
      label(0, 33, "None on the map", "faint");
      hubY = 68;
    }
    boxes.push({ t: ticker, kind: "hub", x: cx - HUB_W / 2, y: hubY, w: HUB_W, h: HUB_H });
    const hubEnd = hubY + HUB_H;

    // Everyone who is neither, beside the company; on a narrow screen, at the end.
    const left = [["Partners", g.partners, "partner"], ["Holds a stake in", g.stakes, "stake"], ["Held in part by", g.holders, "stake"]];
    const right = [["Competes with", g.competitors, "rival"]];
    const room = cx - HUB_W / 2 - 24, beside = room >= 190;
    const sideEnd = beside ? Math.max(chips(0, room, hubY - 14, left), chips(cx + HUB_W / 2 + 24, room, hubY - 14, right)) : 0;
    const push = Math.max(0, sideEnd + 10 - hubEnd);

    // Customers, below.
    label(0, hubEnd + 16 + push, "Customers (" + shown(g.customers).length + ")");
    let end;
    if (g.customers.length) {
      const top = hubEnd + 54 + push, first = boxes.length;
      end = place(g.customers, top, "customer");
      const mine = boxes.slice(first);
      if (!shown(g.customers).length) label(0, hubEnd + 35 + push, "None confirmed", "faint");
      if (g.customers.length <= per) {
        for (const b of mine) {
          line([[cx, hubEnd], [cx, top - 28], [b.x + w / 2, top - 28], [b.x + w / 2, top - 7]], "customer", b.guess);
          if (keep(b)) heads.push({ x: b.x + w / 2, y: top, kind: "customer" });
        }
        // One step further: whom those customers sell to.
        const next = mine.map((b) => groupFor(b.t, relations).customers.filter((r) => r.other !== ticker));
        if (next.some((n) => n.length)) {
          if (next.some((n, i) => keep(mine[i]) && shown(n).length)) label(0, end + 28, "Where it goes next");
          const y = end + 40;
          next.forEach((items, i) => {
            const b = mine[i];
            if (!keep(b)) return;
            if (!shown(items).length) label(b.x + w / 2, y + 17, items.length ? "none confirmed" : "none on the map", "faint", "middle");
            items.forEach((r, k) => boxes.push({ t: r.other, kind: "next", x: b.x + 12, y: y + k * (NEXT_H + 6), w: w - 24, h: NEXT_H, guess: r.status === "guess" }));
          });
          end = y + Math.max(1, ...next.map((n) => n.length)) * (NEXT_H + 6) - 6;
        }
      } else if (shown(g.customers).length) {
        line([[cx, hubEnd], [cx, top - 17]], "customer");
        line([[0, top - 8], [W, top - 8]], "customer");
        heads.push({ x: cx, y: top - 8, kind: "customer" });
      }
    } else {
      end = hubEnd + 35 + push;
      label(0, end, "None on the map", "faint");
    }
    if (!beside) end = Math.max(end, chips(0, W, end + 28, right.concat(left)));
    return { width: W, height: end + 8, boxes: boxes.filter(keep), lines: lines.filter(keep), heads, labels };
  }

  /* What each neighbour is to one company. A pair can have several relations (a
     customer that is also part-owned); the trade between them wins. */
  function rolesFor(ticker, relations) {
    const g = groupFor(ticker, relations), roles = {};
    for (const [key, role] of [["suppliers", "supplier"], ["customers", "customer"], ["competitors", "rival"], ["partners", "partner"], ["stakes", "stake"], ["holders", "stake"]]) {
      for (const r of g[key]) if (!roles[r.other]) roles[r.other] = { role, guess: r.status === "guess" };
    }
    return roles;
  }

  /* The company the screen opens on: yours with the most relations, or the best
     connected one when none of yours is on the map. */
  function defaultCompany(entities, relations) {
    const n = {};
    for (const r of relations) for (const t of [r.from, r.to]) n[t] = (n[t] || 0) + 1;
    const all = Object.keys(n).filter((t) => entities[t]).sort((a, b) => n[b] - n[a] || a.localeCompare(b));
    return all.find((t) => entities[t].in_app) || all[0] || "";
  }

  /* Companies on the map for what was typed, by ticker or name: the closest match
     first, yours ahead of the rest. With nothing typed, all of them, yours first. */
  function findCompanies(entities, query) {
    const q = (query || "").trim().toLowerCase();
    const score = (t) => {
      const tk = t.toLowerCase(), names = [entities[t].name, entities[t].short].map((n) => (n || "").toLowerCase());
      if (!q || tk === q) return 0;
      if (tk.startsWith(q) || names.some((n) => n.startsWith(q))) return 1;
      return names.some((n) => n.includes(q)) ? 2 : 9;
    };
    const mine = (t) => (entities[t].in_app ? 0 : 1), name = (t) => entities[t].name || t;
    return Object.keys(entities).map((t) => [score(t), t]).filter((x) => x[0] < 9)
      .sort((a, b) => a[0] - b[0] || mine(a[1]) - mine(b[1]) || name(a[1]).localeCompare(name(b[1]))).map((x) => x[1]);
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

  const api_ = { layerRows, companyGraph, rolesFor, defaultCompany, findCompanies, shortName, fit, groupFor, scenarioQuestion, counts, KIND_TEXT };
  if (typeof module !== "undefined" && module.exports) module.exports = api_;
  if (typeof document === "undefined" || !document.getElementById("panel-chain")) return;

  /* ---------- the page ---------- */

  const S = { data: null, view: "company", confirmedOnly: false, selected: "", filter: "", error: "", loading: false };
  const D = window.ChainDesigns || { VERSIONS: [] }, VERSION_KEY = "chainVersions";
  /* The version shown in each view, 0 for the old one; remembered in this browser. */
  const picked = { company: 1, whole: 4, table: 7 };
  try {
    const saved = JSON.parse(localStorage.getItem(VERSION_KEY) || "{}");
    for (const v of Object.keys(picked)) if (saved[v] === 0 || D.VERSIONS.some((x) => x.n === saved[v] && x.view === v)) picked[v] = saved[v];
  } catch (e) { /* the defaults */ }
  const version = () => D.VERSIONS.find((x) => x.n === picked[S.view]) || null;
  const panel = $("panel-chain");
  TABS.push("chain");
  $("tab-chain").addEventListener("click", () => showTab("chain"));
  new MutationObserver(() => { if (!panel.hidden) onShow(); }).observe(panel, { attributes: true, attributeFilter: ["hidden"] });

  const visible = () => (S.data ? S.data.relations.filter((r) => !S.confirmedOnly || r.status === "confirmed") : []);
  const nameOf = (t) => (S.data.entities[t] && S.data.entities[t].name) || t;

  async function onShow() {
    if (S.loading) return;
    S.loading = true;
    try { S.data = await api("/api/chain"); S.error = ""; }
    catch (err) { S.error = err.message || "The map could not be loaded."; }
    S.loading = false;
    if (S.data && !S.data.entities[S.selected]) S.selected = "";
    if (S.data && !S.selected) S.selected = defaultCompany(S.data.entities, S.data.relations);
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
      return '<div class="ch-hint"><h3>Pick a company</h3><p>Click a company to see who supplies it, who buys from it, who competes with it, and where each claim comes from.</p>' +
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

  const LEGEND = '<div class="ch-legend"><span><i class="line"></i>solid = confirmed</span><span><i class="line dash"></i>dashed = guess</span><span class="mine">green = in your app</span></div>';

  function companySvg(width) {
    const d = S.data, G = companyGraph(S.selected, d.entities, d.relations, width, S.confirmedOnly);
    const layerName = (t) => { const l = d.layers.find((x) => x.id === d.entities[t].layer); return l ? l.name : ""; };
    const lines = G.lines.slice().sort((a, b) => (b.guess ? 1 : 0) - (a.guess ? 1 : 0)).map((l) =>
      '<path class="ch-line ' + l.kind + (l.guess ? " guess" : "") + '" d="M' + l.pts.map((p) => p.join(" ")).join("L") + '"/>').join("");
    const heads = G.heads.map((h) => '<path class="ch-tip ' + h.kind + '" d="M' + (h.x - 5) + " " + (h.y - 9) + "L" + h.x + " " + h.y + "L" + (h.x + 5) + " " + (h.y - 9) + 'Z"/>').join("");
    const labels = G.labels.map((l) => '<text class="ch-lab ' + l.cls + '" x="' + l.x + '" y="' + l.y + '" text-anchor="' + l.anchor + '">' + esc(l.text) + "</text>").join("");
    const boxes = G.boxes.map((b) => {
      const e = d.entities[b.t], mid = b.x + b.w / 2, hub = b.kind === "hub", two = hub || b.kind === "supplier" || b.kind === "customer";
      const both = b.t + " \u00b7 " + layerName(b.t);
      const sub = !hub ? b.sub || layerName(b.t) : !layerName(b.t) ? b.t : both.length <= 25 ? both : layerName(b.t);
      const text = (y, cls, s, per) => '<text class="' + cls + '" x="' + mid + '" y="' + y + '" text-anchor="middle">' + esc(fit(s, b.w - 10, per)) + "</text>";
      return '<g class="ch-node ' + b.kind + (e.in_app ? " mine" : "") + (b.guess ? " guess" : "") + '" data-t="' + esc(b.t) + '"' + (hub ? "" : ' tabindex="0" role="button"') +
        ' aria-label="' + esc(e.name + (b.guess ? " (guess)" : "")) + '"><title>' + esc(e.name) + "</title>" +
        '<rect x="' + b.x + '" y="' + b.y + '" width="' + b.w + '" height="' + b.h + '" rx="' + (hub ? 8 : 6) + '"/>' +
        (two ? text(b.y + (hub ? 28 : 19), "nm", shortName(d.entities, b.t), hub ? 9.5 : 7.4) + text(b.y + (hub ? 46 : 35), "sub", sub, 6)
          : text(b.y + b.h / 2 + 4, "nm", shortName(d.entities, b.t), 6.3)) + "</g>";
    }).join("");
    return '<svg class="ch-svg" viewBox="0 0 ' + G.width + " " + G.height + '" width="' + G.width + '" height="' + G.height +
      '" role="group" aria-label="Suppliers and customers of ' + esc(nameOf(S.selected)) + '">' + lines + heads + labels + boxes + "</svg>";
  }

  const ROLE_TEXT = { supplier: "supplier", customer: "customer", rival: "competitor", partner: "partner", stake: "stake" };

  function wholeHtml() {
    const d = S.data, roles = S.selected ? rolesFor(S.selected, visible()) : {};
    return '<div class="ch-rows">' + layerRows(d.entities, d.layers).map((l) =>
      '<div class="ch-row"><div class="ch-layer">' + esc(l.name) + '</div><div class="ch-cells">' + l.tickers.map((t) => {
        const e = d.entities[t], sel = t === S.selected, r = roles[t];
        const cls = "ch-cell" + (e.in_app ? " mine" : "") + (sel ? " sel" : r ? " " + r.role + (r.guess ? " guess" : "") : S.selected ? " off" : "");
        return '<button type="button" class="' + cls + '" data-t="' + esc(t) + '" aria-pressed="' + sel + '" title="' + esc(e.name) + '"><span>' + esc(shortName(d.entities, t)) + "</span>" +
          (sel || r ? "<small>" + (sel ? "selected" : ROLE_TEXT[r.role]) + "</small>" : "") + "</button>";
      }).join("") + "</div></div>").join("") + "</div>";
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
    return '<div class="ch-tablewrap"><table class="ch-table"><colgroup><col class="c-co"><col class="c-rel"><col class="c-co"><col><col class="c-st"><col class="c-src"></colgroup><thead><tr><th>From</th><th>Relation</th><th>To</th><th>What</th><th>Status</th><th>Source</th></tr></thead><tbody>' +
      (body || '<tr><td colspan="6" class="ch-faint">Nothing matches.</td></tr>') + "</tbody></table></div>";
  }

  const VIEW_HINT = {
    company: "Search for a company or click one to put it in the middle.",
    whole: "Click a company to see who it works with; switch to Company for its graph.",
    table: "Every relation, with its source.",
  };

  /* The graph is laid out for the width it has, so it is drawn once the card is on the page. */
  let drawnWidth = 0;
  function drawGraph() {
    const el = $("ch-graph");
    drawnWidth = el ? el.clientWidth : 0;
    if (el && drawnWidth) el.innerHTML = companySvg(drawnWidth);
  }
  new ResizeObserver(() => {
    const el = $("ch-graph");
    if (el && el.clientWidth && Math.abs(el.clientWidth - drawnWidth) > 1) { drawGraph(); wireNodes(); }
  }).observe(panel);

  /* The numbered version, into the card that is already on the page, so it can move what it has. */
  let versionWidth = 0;
  function drawVersion(still, jump) {
    const host = $("ch-version"), v = version(), d = S.data;
    if (!host || !v) return;
    versionWidth = host.clientWidth;
    D.draw(host, v.n, { entities: d.entities, layers: d.layers, relations: visible(), rows: layerRows(d.entities, d.layers), selected: S.selected,
      still: !!still, jump: jump || "", esc, name: (t) => shortName(d.entities, t), pick: (t) => pick(t) });
    const ask = $("ch-askbar");
    if (!ask) return;
    ask.innerHTML = S.selected && v.n <= 3 ? "<span>Ask the Analyst about " + esc(shortName(d.entities, S.selected)) + ':</span><button type="button" class="btn" data-ask="down">If it disappoints\u2026</button><button type="button" class="btn" data-ask="up">If it surprises\u2026</button><span class="ch-faint">Fills the text box; you press send.</span>' : "";
    wireAsk();
  }
  new ResizeObserver(() => {
    const host = $("ch-version");
    if (host && host.clientWidth && Math.abs(host.clientWidth - versionWidth) > 1) { if (picked[S.view] === 1) drawVersion(true); else versionWidth = host.clientWidth; }
  }).observe(panel);

  function draw() {
    if (S.error && !S.data) { panel.innerHTML = '<section class="card ch-card"><p class="ch-msg">' + esc(S.error) + "</p></section>"; return; }
    const d = S.data;
    if (!d) { panel.innerHTML = '<section class="card ch-card"><p class="ch-msg">Loading the map\u2026</p></section>'; return; }
    const c = counts(d.relations), v = version();
    if (!S.selected && v && (S.view === "company" || v.n === 8)) S.selected = defaultCompany(d.entities, d.relations);
    const problems = d.problems && d.problems.length
      ? '<div class="ch-problems"><b>' + d.problems.length + " line" + (d.problems.length === 1 ? "" : "s") + " in the file were skipped:</b> " + esc(d.problems.slice(0, 3).join("; ")) + (d.problems.length > 3 ? "\u2026" : "") + "</div>" : "";
    /* The controls are the same size in every view (the text box finds a company in one
       view, filters in another and keeps its room in the third) and the hint sits below
       them, so nothing moves them. */
    const box = S.view === "company" || (v && v.n !== 6)
      ? '<div class="ch-find"><input type="search" id="ch-find" class="ch-filter" placeholder="Find a company" aria-label="Find a company by name or ticker" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="ch-find-list">' +
        '<div class="search-list" id="ch-find-list" role="listbox" hidden></div></div>'
      : '<input type="search" id="ch-filter" class="ch-filter' + (S.view === "table" && !v ? "" : " unused") + '" placeholder="Filter relations" aria-label="Filter relations" value="' + esc(S.filter) + '">';
    const head = '<section class="card ch-card"><div class="ch-top"><h2 class="ch-title">Supply chain</h2>' +
      '<div class="ch-controls">' + box +
      '<div class="ch-seg" role="group" aria-label="View">' +
      [["whole", "Whole chain"], ["company", "Company"], ["table", "Relations"]].map(([k, l]) => '<button type="button" data-view="' + k + '" aria-pressed="' + (S.view === k) + '">' + l + "</button>").join("") + "</div>" +
      '<label class="ch-check"><input type="checkbox" id="ch-conf"' + (S.confirmedOnly ? " checked" : "") + "> Confirmed only</label></div></div>" +
      '<div class="ch-sub">' + (v ? v.hint : VIEW_HINT[S.view]) + " " + c.confirmed + " confirmed \u00b7 " + c.guess + " guesses" +
      (d.updated ? " \u00b7 collected " + esc(d.updated) : "") + "</div>" +
      '<div class="ch-ver"><span>Version</span><div class="ch-seg" role="group" aria-label="Version of this view">' +
      D.VERSIONS.filter((x) => x.view === S.view).map((x) => '<button type="button" data-version="' + x.n + '" aria-pressed="' + (x === v) + '"><b>' + x.n + "</b>" + esc(x.name) + "</button>").join("") +
      '<button type="button" data-version="0" aria-pressed="' + !v + '">Old</button></div></div>' + problems + "</section>";
    if (!d.relations.length) {
      panel.innerHTML = head + '<section class="card ch-card"><p class="ch-msg"><b>No relations yet.</b> The map is read from <code>data/chain/relations.json</code>, which is collected from public sources ' +
        "with a link for every confirmed claim. Ask Claude Code to build or refresh it; the Analyst only reads.</p></section>";
    } else if (v) {
      panel.innerHTML = head + '<div class="ch-body wide"><section class="card ch-card ch-main"><div class="cv" id="ch-version"></div><div class="ch-askbar" id="ch-askbar"></div></section></div>';
      drawVersion();
    } else {
      panel.innerHTML = head + '<div class="ch-body ' + S.view + '"><section class="card ch-card ch-main">' + (S.view === "company" ? '<div id="ch-graph"></div>' + LEGEND : S.view === "whole" ? wholeHtml() + LEGEND : tableHtml()) + "</section>" +
        '<aside class="card ch-card ch-side" id="ch-side">' + detail() + "</aside></div>";
    }
    drawGraph();
    wire();
  }

  /* In a narrow window the details sit below the graph, and a click goes down to them;
     a search stays on the graph it was made for. */
  function pick(t, stay) {
    S.selected = t;
    if ($("ch-version") && version()) {
      drawVersion(false, stay ? t : "");
      const find = $("ch-find"); if (find && stay) { find.value = ""; find.blur(); $("ch-find-list").hidden = true; find.setAttribute("aria-expanded", "false"); }
      return;
    }
    draw();
    const side = $("ch-side"); if (side && !stay && window.innerWidth < 1100) side.scrollIntoView({ block: "nearest" });
  }

  function wireNodes() {
    panel.querySelectorAll(".ch-node[role]").forEach((n) => {
      n.addEventListener("click", () => pick(n.dataset.t));
      n.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(n.dataset.t); } });
    });
  }

  /* The company search: a list under the box, by mouse or by arrows and Enter. */
  function wireFind() {
    const input = $("ch-find"), list = $("ch-find-list");
    if (!input) return;
    let found = [], active = -1;
    const mark = () => {
      [...list.querySelectorAll(".search-item")].forEach((b, i) => {
        b.classList.toggle("on", i === active);
        b.setAttribute("aria-selected", String(i === active));
        if (i === active) b.scrollIntoView({ block: "nearest" });
      });
      if (active >= 0) input.setAttribute("aria-activedescendant", "ch-find-" + active); else input.removeAttribute("aria-activedescendant");
    };
    const open = (on) => { list.hidden = !on; input.setAttribute("aria-expanded", String(on)); };
    const update = () => {
      const ents = S.data.entities;
      found = findCompanies(ents, input.value);
      active = input.value.trim() && found.length ? 0 : -1;
      list.innerHTML = found.map((t, i) => '<button type="button" tabindex="-1" role="option" class="search-item" id="ch-find-' + i + '" data-find="' + esc(t) + '"><span class="tkr">' + esc(t) +
        '</span><span class="sn">' + esc(nameOf(t)) + '</span><span class="sc">' + (ents[t].in_app ? "in your app" : "") + "</span></button>").join("") ||
        '<p class="ch-faint ch-find-none">Not on the map.</p>';
      open(true);
      list.scrollTop = 0;
      mark();
    };
    input.addEventListener("focus", update);
    input.addEventListener("click", () => { if (list.hidden) update(); });
    input.addEventListener("input", update);
    input.addEventListener("blur", () => open(false));
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (list.hidden) update();
        if (!found.length) return;
        const down = e.key === "ArrowDown";
        active = active < 0 ? (down ? 0 : found.length - 1) : (active + (down ? 1 : -1) + found.length) % found.length;
        mark();
      } else if (e.key === "Enter" && !list.hidden && found[active]) { e.preventDefault(); pick(found[active], true); }
      else if (e.key === "Escape") { input.value = ""; open(false); }
    });
    list.addEventListener("mousedown", (e) => e.preventDefault());   // keep the caret, so the click still finds the list open
    list.addEventListener("click", (e) => { const b = e.target.closest("[data-find]"); if (b) pick(b.dataset.find, true); });
  }

  function wire() {
    wireFind();
    panel.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => {
      S.view = b.dataset.view;
      if (S.view === "company" && !S.selected) S.selected = defaultCompany(S.data.entities, S.data.relations);
      draw();
      const now = panel.querySelector('[data-view="' + S.view + '"]'); if (now) now.focus({ preventScroll: true });
    }));
    panel.querySelectorAll("[data-version]").forEach((b) => b.addEventListener("click", () => {
      picked[S.view] = +b.dataset.version;
      try { localStorage.setItem(VERSION_KEY, JSON.stringify(picked)); } catch (e) { /* only for this visit */ }
      draw();
      const now = panel.querySelector('[data-version="' + picked[S.view] + '"]'); if (now) now.focus({ preventScroll: true });
    }));
    const conf = $("ch-conf"); if (conf) conf.addEventListener("change", () => { S.confirmedOnly = conf.checked; draw(); $("ch-conf").focus({ preventScroll: true }); });
    const flt = $("ch-filter"); if (flt) flt.addEventListener("input", () => {
      S.filter = flt.value; const pos = flt.selectionStart; draw(); const n = $("ch-filter"); if (n) { n.focus(); n.setSelectionRange(pos, pos); }
    });
    wireNodes();
    panel.querySelectorAll(".ch-cell").forEach((b) => b.addEventListener("click", () => {
      const t = b.dataset.t;
      pick(t === S.selected ? "" : t);
      const now = [...panel.querySelectorAll(".ch-cell")].find((x) => x.dataset.t === t); if (now) now.focus({ preventScroll: true });
    }));
    panel.querySelectorAll(".ch-link").forEach((b) => b.addEventListener("click", () => pick(b.dataset.t)));
    wireAsk();
  }

  function wireAsk() {
    panel.querySelectorAll("[data-ask]").forEach((b) => { b.onclick = () => {
      const q = scenarioQuestion(nameOf(S.selected), S.selected, b.dataset.ask);
      if (typeof window.analystAsk === "function") window.analystAsk(q);
    }; });
  }
})();
