"use strict";

/* Supply chain: who sells to whom around your companies, from GET /api/chain
   (app/chain.py). One set of boxes and lines, one per company and one per relation,
   in four layouts: the whole chain in stages, one company with its suppliers and
   customers, the effects of an event on it, and the list of relations. A box is
   never redrawn, only moved, so the eye can follow a company from view to view.

   Every relation is "confirmed" with named sources (solid line) or a "guess" with a
   reason (dashed), in every view. The map holds no amounts, so the page shows who is
   connected and how sure that is, never how much. Nothing here edits the file: it is
   collected elsewhere.

   The top half is pure (the map, effects, routes, wording and the layouts as plain
   numbers) and is what scripts/test_chain.js checks. The bottom half touches the
   page. Loaded after app.js (TABS, showTab, api, $), motion.js (M) and company.js
   (openCompany); chat.js adds window.analystAsk. */

(function () {
  /* ================= pure ================= */

  const KIND = { supplies: "supplies", competes: "competes with", partner: "partners with", invests: "holds a stake in" };
  const PLAIN = {
    equipment: "Machines that make and test chips", foundry: "Factories that print the chips", memory: "Memory the chips cannot work without",
    chips: "Designers of the AI processors", network: "Cables, lasers and switches between them", power: "Electricity and cooling",
    systems: "Assembly into servers and racks", cloud: "Data centres that rent out computing", apps: "Companies that train and sell AI",
  };
  const EVENTS = [["more", "spends more"], ["less", "spends less"], ["beat", "surprises"], ["miss", "disappoints"], ["stop", "cannot deliver"]];
  const evText = (id) => (EVENTS.find((e) => e[0] === id) || ["", ""])[1];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const pl = (n, one, many) => n + " " + (n === 1 ? one : many || one + "s");
  const and = (a) => (a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);

  /* The answer of /api/chain with the lookups every view needs. `conf` leaves the guesses out of rels(). */
  function chainMap(d) {
    const E = d.entities, ALL = d.relations.map((r, i) => ({ ...r, i, guess: r.status !== "confirmed" })), SURE = ALL.filter((r) => !r.guess);
    const K = { E, ALL, conf: false };
    K.rels = () => (K.conf ? SURE : ALL);
    /* a name for a small box: the short one from the file, else the full one when it fits, else the ticker */
    K.nm = (t) => { const e = E[t] || {}; return e.short || (e.name && e.name.length <= 14 ? e.name : t); };
    K.full = (t) => (E[t] && E[t].name) || t;
    K.mine = (t) => !!(E[t] && E[t].in_app);
    const byName = (a, b) => K.nm(a).localeCompare(K.nm(b)), mineFirst = (a, b) => K.mine(b) - K.mine(a) || byName(a, b);
    K.order = (a, b) => a.guess - b.guess || mineFirst(a.o, b.o);
    K.names = Object.keys(E).sort(byName);
    /* the stages, upstream to downstream; one with no company is left out, yours come first in each */
    K.layers = d.layers.map((l) => ({ ...l, plain: PLAIN[l.id] || "", t: K.names.filter((t) => E[t].layer === l.id).sort(mineFirst) })).filter((l) => l.t.length);
    K.noLayer = K.names.filter((t) => !K.layers.some((l) => l.id === E[t].layer)).sort(mineFirst);
    K.layer = (t) => { const l = K.layers.find((x) => x.id === E[t].layer); return l ? l.name : "No stage yet"; };
    const deg = {};
    for (const r of ALL) for (const t of [r.from, r.to]) deg[t] = (deg[t] || 0) + 1;
    K.linked = K.names.filter((t) => deg[t]);
    const best = K.linked.slice().sort((a, b) => deg[b] - deg[a] || a.localeCompare(b));
    /* what the screen opens on: yours with the most relations, or the best connected one */
    K.first = best.find(K.mine) || best[0] || K.names[0] || "";
    return K;
  }

  /* Companies for what was typed, by ticker or name: the closest match first, yours
     ahead of the rest. With nothing typed, all of them. */
  function findCompanies(K, query) {
    const q = (query || "").trim().toLowerCase();
    const score = (t) => {
      const tk = t.toLowerCase(), names = [K.full(t), K.nm(t)].map((n) => n.toLowerCase());
      if (!q || tk === q) return 0;
      if (tk.startsWith(q) || names.some((n) => n.startsWith(q))) return 1;
      return names.some((n) => n.includes(q)) ? 2 : 9;
    };
    return K.names.map((t) => [score(t), t]).filter((x) => x[0] < 9)
      .sort((a, b) => a[0] - b[0] || K.mine(b[1]) - K.mine(a[1]) || K.full(a[1]).localeCompare(K.full(b[1]))).map((x) => x[1]);
  }

  /* Everything one company has to do with the rest, in four groups: sup(pliers),
     cus(tomers), riv(als) and tie (stakes and partnerships). `o` is the other company. */
  function groups(t, rels, K) {
    const g = { sup: [], cus: [], riv: [], tie: [] };
    for (const r of rels) {
      if (r.from !== t && r.to !== t) continue;
      const out = r.from === t, x = { r, o: out ? r.to : r.from, guess: r.guess, tag: "" };
      if (r.kind === "supplies") { x.tag = r.short || ""; g[out ? "cus" : "sup"].push(x); }
      else if (r.kind === "competes") { x.tag = "competitor"; g.riv.push(x); }
      else { x.tag = r.kind === "partner" ? "partner" : out ? K.nm(t) + " invests in it" : "invests in " + K.nm(t); g.tie.push(x); }
    }
    for (const k of Object.keys(g)) g[k].sort(K.order);
    return g;
  }

  /* Who feels an event: along the deliveries step by step (suppliers when the company buys
     more or less, customers when it cannot deliver), then rivals, owners and partners. A
     company counts once, at its nearest step. It is a guess when every way to it holds a
     guess. sign 0 = the map cannot tell which way it goes. */
  function effects(t, ev, rels, max, K) {
    if (!ev) return [];
    const up = ev !== "stop", sign = ev === "more" || ev === "beat" ? 1 : -1, seen = new Set(), out = [], side = [];
    const push = (e) => { seen.add(e.o); out.push(e); };
    if (ev === "beat" || ev === "miss" || ev === "stop") for (const r of rels) {
      if (r.kind === "supplies" || (r.from !== t && r.to !== t)) continue;
      const o = r.from === t ? r.to : r.from, role = r.kind === "competes" ? "riv" : r.kind === "invests" && r.to === t ? "own" : "tie";
      if (ev === "stop" && role !== "riv") continue;
      side.push({ o, step: 1, path: [r], links: [], guess: r.guess, vias: [], role, sign: role === "riv" ? (ev === "stop" ? 1 : 0) : role === "own" ? sign : 0 });
    }
    const rank = { riv: 0, own: 1, tie: 2 };                              // with two ties to one company, the rivalry is told first
    side.sort((a, b) => rank[a.role] - rank[b.role]);
    let level = [{ o: t, path: [], guess: false }];
    for (let step = 1; step <= max && level.length; step++) {
      const found = new Map();
      for (const a of level) for (const r of rels) {
        if (r.kind !== "supplies" || (up ? r.to : r.from) !== a.o) continue;
        const o = up ? r.from : r.to, guess = a.guess || r.guess, had = found.get(o);
        if (o === t || seen.has(o)) continue;
        if (!had) { found.set(o, { o, step, path: a.path.concat(r), guess, vias: step > 1 ? [a.o] : [], role: up ? "sup" : "cus", sign, links: [r] }); continue; }
        had.links.push(r);
        if (step > 1 && !had.vias.includes(a.o)) had.vias.push(a.o);
        if (had.guess && !guess) { had.guess = false; had.path = a.path.concat(r); }
      }
      level = [...found.values()];
      level.forEach(push);
      if (step === 1) side.forEach((e) => { if (!seen.has(e.o)) push(e); });
    }
    return out.sort((a, b) => a.step - b.step || K.order(a, b));
  }

  const tone = (e) => (e.sign > 0 ? "up" : e.sign < 0 ? "dn" : "op");
  function word(e, ev) {
    if (e.role === "riv") return ev === "stop" ? "may take its buyers" : "either way";
    if (e.role === "own") return e.sign > 0 ? "its stake gains" : "its stake loses";
    if (e.role === "tie") return "either way";
    if (ev === "stop") return e.step === 1 ? "waits for goods" : "may wait too";
    return e.sign > 0 ? "more orders" : "fewer orders";
  }
  /* the same in one sentence, only from what the relation says */
  function reason(e, t, ev, K) {
    const o = K.nm(e.o), n = K.nm(t), r = e.path[e.path.length - 1], what = r.short ? " (" + r.short + ")" : "";
    if (e.role === "sup") return o + " sells to " + K.nm(r.to) + what + (e.step > 1 ? ", which sells to " + n : "") + ".";
    if (e.role === "cus") return o + " buys from " + K.nm(r.from) + what + (e.step > 1 ? ", which buys from " + n : "") + ".";
    if (e.role === "riv") return o + " competes with " + n + ". " + (ev === "stop" ? "Buyers who cannot wait may turn to it." : ev === "miss" ? "It may win buyers, or share the same weak market." : "It may lose buyers, or ride the same strong market.");
    if (e.role === "own") return o + " holds a stake in " + n + ", so its stake " + (e.sign > 0 ? "gains" : "loses") + " with it.";
    return (r.kind === "partner" ? o + " works with " + n : n + " invests in " + o) + ". The map does not say which way this goes.";
  }
  /* the conclusion above the picture, and how much of it rests on confirmed relations */
  function summary(t, ev, eff, K) {
    const trade = eff.filter((e) => e.role === "sup" || e.role === "cus"), s1 = trade.filter((e) => e.step === 1), s2 = trade.filter((e) => e.step > 1);
    const riv = eff.filter((e) => e.role === "riv"), own = eff.filter((e) => e.role === "own"), open = eff.filter((e) => e.sign === 0), who = ev === "stop" ? "customer" : "supplier";
    const verb = (k) => (ev === "stop" ? (k === 1 ? "waits" : "wait") + " for goods" : (k === 1 ? "gets " : "get ") + (ev === "less" || ev === "miss" ? "fewer" : "more") + " orders");
    const parts = [s1.length ? pl(s1.length, who) + " " + verb(s1.length) + " first" : "no " + who + " on the map feels it"];
    if (s2.length) parts.push(s2.length + " more " + (s2.length === 1 ? "follows" : "follow") + " further along");
    if (ev === "stop" && riv.length) parts.push(pl(riv.length, "rival") + " may take its buyers");
    if (own.length) parts.push(pl(own.length, "owner") + " " + (own.length === 1 ? "sees its" : "see their") + " stake " + (ev === "beat" ? "gain" : "lose"));
    if (open.length) parts.push(open.length + " could go either way");
    return "If " + K.nm(t) + " " + evText(ev) + ", " + and(parts) + ".";
  }
  function sureText(eff, K) {
    if (!eff.length) return "";
    const ok = eff.filter((e) => !e.guess).length, mine = eff.filter((e) => K.mine(e.o));
    return (ok === eff.length ? (ok === 1 ? "It rests" : "All " + ok + " rest") + " on confirmed relations only."
      : ok + " of " + eff.length + " " + (ok === 1 ? "rests" : "rest") + " on confirmed relations only; the way to the other " + (eff.length - ok) + " holds a guess.") +
      (mine.length ? " In your app: " + and(mine.map((e) => K.nm(e.o))) + "." : " None of them is in your app.");
  }

  /* All shortest ways between two companies, as [{t}, {t, r}, ...]. Rivalry is not a
     connection; of two relations between the same pair the delivery is shown. */
  function routes(from, to, rels) {
    if (from === to) return [];
    const near = (t) => rels.filter((r) => r.kind !== "competes" && (r.from === t || r.to === t))
      .sort((a, b) => (b.kind === "supplies") - (a.kind === "supplies")).map((r) => ({ r, o: r.from === t ? r.to : r.from }));
    const seen = new Set([from]);
    let level = [[{ t: from }]];
    while (level.length) {
      const next = [], now = new Set();
      for (const p of level) {
        const done = new Set();
        for (const { r, o } of near(p[p.length - 1].t)) if (!seen.has(o) && !done.has(o)) { done.add(o); now.add(o); next.push(p.concat({ t: o, r })); }
      }
      const hit = next.filter((p) => p[p.length - 1].t === to);
      if (hit.length) return hit;
      now.forEach((t) => seen.add(t));
      level = next;
    }
    return [];
  }
  /* Up to three pairs worth trying: your own companies that are connected only through others. */
  function examples(tickers, rels) {
    const out = [];
    for (const a of tickers) {
      if (out.length === 3) break;
      if (out.flat().includes(a)) continue;
      const b = tickers.find((t) => t !== a && !out.flat().includes(t) && (routes(a, t, rels)[0] || []).length > 2);
      if (b) out.push([a, b]);
    }
    return out;
  }
  /* Everyone up (or down) the deliveries from one company, however far. */
  function reach(t, rels, up) {
    const a = up ? "to" : "from", b = up ? "from" : "to", seen = new Set([t]), queue = [t];
    while (queue.length) { const x = queue.shift(); for (const r of rels) if (r.kind === "supplies" && r[a] === x && !seen.has(r[b])) { seen.add(r[b]); queue.push(r[b]); } }
    seen.delete(t);
    return seen;
  }

  /* The question the buttons put in the chat box. The Analyst answers in Polish. */
  function scenarioQuestion(name, ticker, direction) {
    const who = name && name !== ticker ? name + " (" + ticker + ")" : ticker;
    const what = direction === "up" ? "wypada wyraźnie lepiej od oczekiwań w następnym raporcie" : "rozczarowuje w następnym raporcie";
    return "Scenariusz: " + who + " " + what + ". Kto z moich spółek zyska, a kto straci? " +
      "Użyj mapy łańcucha dostaw i przy każdej relacji napisz, czy jest potwierdzona, czy to zgadywanie.";
  }

  /* ---------- the layouts, as plain numbers ----------
     Each fills T: n = boxes {ticker: {x,y,w,h}}, nc = their classes, sub = their second
     line, l = lines {"l"+relation: 8 numbers, a cubic curve}, lc = the lines' classes,
     tx = headings and labels [{x,y,w,c,h: html}], H = height. `tw(text, font)` measures
     text; `sel` is the selected company. */
  const blank = () => ({ H: 0, n: {}, l: {}, tx: [], nc: {}, sub: {}, lc: {} });
  const across = (x0, y0, x1, y1) => { const m = (x0 + x1) / 2; return [x0, y0, m, y0, m, y1, x1, y1]; };
  const down = (x0, y0, x1, y1) => { const m = (y0 + y1) / 2; return [x0, y0, x0, m, x1, m, x1, y1]; };
  /* a line between two boxes, from the side that faces the other */
  function join(a, b) {
    if (a.x === b.x && a.w === b.w) { const x = a.x + a.w; return [x, a.y + a.h / 2, x + 17, a.y + a.h / 2, x + 17, b.y + b.h / 2, x, b.y + b.h / 2]; }   // the same column: beside the boxes, not behind them
    if (b.x >= a.x + a.w) return across(a.x + a.w, a.y + a.h / 2, b.x, b.y + b.h / 2);
    if (a.x >= b.x + b.w) return across(a.x, a.y + a.h / 2, b.x + b.w, b.y + b.h / 2);
    return b.y > a.y ? down(a.x + a.w / 2, a.y + a.h, b.x + b.w / 2, b.y) : down(a.x + a.w / 2, a.y, b.x + b.w / 2, b.y + b.h);
  }
  /* small boxes that wrap; returns where they end */
  function flow(list, x0, y0, room, h, w, put) {
    let x = x0, y = y0;
    for (const t of list) {
      const k = Math.min(room, typeof w === "function" ? w(t) : w);
      if (x > x0 && x + k > x0 + room) { x = x0; y += h + 8; }
      put(t, { x, y, w: k, h });
      x += k + 8;
    }
    return list.length ? y + h : y0;
  }
  const head = (title, n) => esc(title) + " <span>" + n + "</span>";
  /* everyone the layout left out waits below it, so nobody disappears */
  function tray(T, w, K, tw, title) {
    const rest = K.names.filter((t) => !T.n[t]);
    if (!rest.length) return;
    T.tx.push({ x: 0, y: T.H + 12, w, c: "ch-h", h: head(title, rest.length) });
    T.H = flow(rest, 0, T.H + 36, w, 28, (t) => tw(K.nm(t), "500 12px") + 23 + (K.mine(t) ? 12 : 0), (t, b) => { T.n[t] = b; T.nc[t] = "rest"; });
  }

  function layWhole(K, sel, w) {
    const T = blank(), cols = w >= 1000, L = K.layers, g = groups(sel, K.rels(), K), W = { sup: "supplier", cus: "customer", riv: "competitor", tie: "tied" };
    const stage = (l, i) => "<b>" + (i + 1) + ". " + esc(l.name) + "</b><span>" + esc(l.plain) + "</span>";
    if (cols) {
      const gap = 20, cw = (w - gap * (L.length - 1)) / Math.max(5, L.length);        // a map with few stages keeps boxes of a sane width
      L.forEach((l, i) => { const x = i * (cw + gap); T.tx.push({ x, y: 0, w: cw, c: "ch-stage", h: stage(l, i) }); l.t.forEach((t, j) => { T.n[t] = { x, y: 104 + j * 52, w: cw, h: 44 }; }); });
      T.H = L.length ? 104 + 52 * Math.max(...L.map((l) => l.t.length)) : 0;
    } else {
      const lw = w >= 560 ? 210 : 0;
      let y = 0;
      L.forEach((l, i) => {
        T.tx.push({ x: 0, y, w: lw ? lw - 20 : w, c: "ch-stage", h: stage(l, i) });
        y = Math.max(flow(l.t, lw, lw ? y + 2 : y + 40, w - lw, 44, lw ? 118 : (w - 16) / 3, (t, b) => { T.n[t] = b; }), y + 38) + 22;
      });
      T.H = y;
    }
    if (K.noLayer.length) {
      const bare = !K.noLayer.some((t) => K.linked.includes(t));
      T.tx.push({ x: 0, y: T.H + 10, w, c: "ch-h", h: bare ? "No stage and no relation recorded yet" : "No stage recorded yet" });
      T.H = flow(K.noLayer, 0, T.H + 34, w, 44, w >= 560 ? 118 : (w - 16) / 3, (t, b) => { T.n[t] = b; });
    }
    for (const r of K.ALL) T.l["l" + r.i] = join(T.n[r.from], T.n[r.to]);
    for (const k of ["tie", "riv", "cus", "sup"]) for (const x of g[k]) {             // of several roles the delivery is named
      T.nc[x.o] = "tied" + (x.guess ? " g" : ""); T.sub[x.o] = W[k];
      if (cols) T.lc["l" + x.r.i] = "on" + (x.guess ? " g" : "");
    }
    T.nc[sel] = "me"; T.sub[sel] = "selected";
    return T;
  }

  function layCompany(K, sel, w, tw) {
    const T = blank(), g = groups(sel, K.rels(), K), every = groups(sel, K.ALL, K), none = (k) => (K.conf && every[k].length ? "none confirmed" : "nobody on the map");
    const tight = w < 760, cw = tight ? Math.floor((w - 28) / 3) : w < 1000 ? 168 : 200, hw = tight ? cw : w < 1000 ? 150 : 190, h = 46, gap = 9, y0 = 30;
    const rows = Math.max(g.sup.length, g.cus.length, 2), mid = y0 + (rows * (h + gap) - gap) / 2, room = (w - hw) / 2 - cw - 20;
    T.n[sel] = { x: (w - hw) / 2, y: mid - 41, w: hw, h: 82 }; T.nc[sel] = "hub"; T.sub[sel] = K.layer(sel);
    for (const k of ["sup", "cus"]) {
      const right = k === "cus", x = right ? w - cw : 0, n = g[k].length, top = mid - (n * (h + gap) - gap) / 2;
      T.tx.push({ x, y: 0, w: cw, c: "ch-h" + (right ? " r" : ""), h: head(right ? "Sells to" : "Buys from", n) });
      if (!n) T.tx.push({ x, y: mid - 10, w: cw, c: "ch-none" + (right ? " r" : ""), h: none(k) });
      g[k].forEach((q, i) => {
        const y = top + i * (h + gap), id = "l" + q.r.i, hy = mid + (i - (n - 1) / 2) * Math.min(9, 64 / n), sub = tight ? q.tag : K.layer(q.o);
        /* a company that both sells to it and buys from it has one box, on the left; on the right stands a stand-in */
        if (T.n[q.o]) T.tx.push({ x, y, w: cw, h2: h, c: "ch-twin" + (q.guess ? " g" : ""), h: '<button type="button" data-pick="' + esc(q.o) + '" data-o="' + esc(q.o) + '"><b>' + esc(K.nm(q.o)) + "</b><small>" + esc(tight ? q.tag : "also a supplier") + "</small></button>" });
        else { T.n[q.o] = { x, y, w: cw, h }; T.nc[q.o] = q.guess ? "g" : ""; T.sub[q.o] = sub; }
        T.lc[id] = "on" + (q.guess ? " g" : "");
        T.l[id] = right ? across((w + hw) / 2, hy, x, y + h / 2) : across(cw, y + h / 2, (w - hw) / 2, hy);
        if (!tight) T.tx.push({ x: right ? x - 10 - room : cw + 10, y: y + h / 2 - 12, w: room, c: "ch-lab" + (right ? " r" : ""),
          h: '<button type="button" data-proof="' + q.r.i + '" data-o="' + esc(q.o) + '" aria-label="' + esc("Source: " + headline(q.r, K)) + '">' + esc(q.tag || "source") + "</button>" });
      });
    }
    /* rivals and ties below: a company already drawn above gets a small note instead of a second box */
    const y = y0 + rows * (h + gap) + 18, half = tight ? w : (w - 28) / 2, ends = [];
    [["riv", "Fights for the same customers"], ["tie", "Tied by an investment or a partnership"]].forEach(([k, title], i) => {
      const x = tight ? 0 : i * (half + 28), top = tight && i ? ends[0] + 18 : y, also = g[k].filter((q) => T.n[q.o]);
      const own = g[k].filter((q, j, a) => !T.n[q.o] && a.findIndex((z) => z.o === q.o) === j), tags = (o) => g[k].filter((q) => q.o === o).map((q) => q.tag).join(", ");
      T.tx.push({ x, y: top, w: half, c: "ch-h", h: head(title, g[k].length) });
      let end = flow(own, x, top + 26, half, 42, tight ? (half - 8) / 2 : 158, (q, b) => { T.n[q.o] = b; T.nc[q.o] = q.guess ? "g" : ""; T.sub[q.o] = tags(q.o); });
      if (!g[k].length) { T.tx.push({ x, y: top + 26, w: half, c: "ch-none", h: none(k) }); end = top + 44; }
      if (also.length) end = flow(also, x, end + (own.length ? 8 : 0), half, 28, (q) => tw(K.nm(q.o), "700 12px") + tw(" " + q.tag, "400 12px") + 26,
        (q, b) => T.tx.push({ x: b.x, y: b.y, w: b.w, h2: 28, c: "ch-also" + (q.guess ? " g" : ""), h: '<button type="button" data-proof="' + q.r.i + '" data-o="' + esc(q.o) + '"><b>' + esc(K.nm(q.o)) + "</b> " + esc(q.tag) + "</button>" }));
      ends.push(end);
    });
    T.H = Math.max(...ends) + 14;
    tray(T, w, K, tw, "Not tied to " + K.nm(sel) + " directly");
    return T;
  }

  function layEvent(K, sel, w, tw, ev) {
    const T = blank(), eff = effects(sel, ev, K.rels(), 2, K), trade = eff.filter((e) => e.role === "sup" || e.role === "cus"), side = eff.filter((e) => !trade.includes(e));
    const s1 = trade.filter((e) => e.step === 1), s2 = trade.filter((e) => e.step === 2), up = ev !== "stop", tight = w < 760, slim = w < 1000, y0 = 54, h = 46, gap = 9, n = esc(K.nm(sel));
    const t1 = head("Feels it first", s1.length) + "<small>" + (up ? "sells directly to " : "buys directly from ") + n + "</small>";
    const t2 = head("One step further", s2.length) + "<small>" + (up ? "sells to those companies" : "buys from those companies") + "</small>";
    const set = (e, b) => {
      const via = e.vias.length ? (slim ? ", via " : " · via ") + K.nm(e.vias[0]) + (e.vias.length > 1 ? " +" + (e.vias.length - 1) : "") : "";
      T.n[e.o] = b; T.nc[e.o] = tone(e) + (e.guess ? " g" : ""); T.sub[e.o] = (slim && via ? word(e, ev).replace(" orders", "") : word(e, ev)) + via;
    };
    if (tight) {
      T.n[sel] = { x: 0, y: 0, w, h: 56 };
      let y = 74;
      for (const [title, list] of [[t1, s1], [t2, s2]]) {
        T.tx.push({ x: 0, y, w, c: "ch-h", h: title });
        y = flow(list, 0, y + 44, w, h, (w - 8) / 2, set);
        if (!list.length) { T.tx.push({ x: 0, y, w, c: "ch-none", h: "Nobody on the map." }); y += 18; }
        y += 20;
      }
      T.H = y;
    } else {
      const hw = slim ? 140 : 190, c1 = slim ? 136 : 220, two = s2.length > 7, c2 = two ? (slim ? 190 : 196) : c1, w2 = two ? c2 * 2 + 8 : c2, g = (w - hw - c1 - w2) / 2;
      const r2 = Math.ceil(s2.length / (two ? 2 : 1)), rows = Math.max(s1.length, r2, 2), lift = two ? (h + gap) / 2 : 0, mid = y0 + (rows * (h + gap) - gap) / 2;
      const X = up ? [w - hw, w2 + g, 0] : [0, hw + g, w - w2], from = (k) => mid - (k * (h + gap) - gap) / 2;
      T.n[sel] = { x: X[0], y: mid - 41, w: hw, h: 82 };
      T.tx.push({ x: X[0], y: 0, w: hw, c: "ch-h", h: "Here it starts" }, { x: X[1], y: 0, w: c1, c: "ch-h", h: t1 }, { x: X[2], y: 0, w: w2, c: "ch-h", h: t2 });
      s1.forEach((e, i) => set(e, { x: X[1], y: from(s1.length) + i * (h + gap), w: c1, h }));
      s2.forEach((e, i) => { const c = two ? i % 2 : 0, r = two ? i >> 1 : i; set(e, { x: X[2] + (up && two ? 1 - c : c) * (c2 + 8), y: from(r2) + r * (h + gap) + c * lift, w: c2, h }); });
      [[s1, 1, c1], [s2, 2, w2]].forEach(([l, i, cw]) => { if (!l.length) T.tx.push({ x: X[i], y: mid - 10, w: cw, c: "ch-none", h: "Nobody on the map." }); });
      T.H = y0 + rows * (h + gap) + lift;
      /* the outer column stands half a row lower, so its lines run in the gaps of the inner one */
      if (two) s2.forEach((e, i) => {
        if (i % 2) for (const r of e.links) {
          const a = T.n[r.from], b = T.n[r.to], out = T.n[e.o], y = out.y + h / 2, x = up ? X[2] + w2 : X[2];
          T.l["l" + r.i] = up ? [out.x + c2, y, x, y, x, y, x, y, ...across(x, y, b.x, b.y + b.h / 2).slice(2)] : [...across(a.x + a.w, a.y + a.h / 2, x, y), x, y, x, y, out.x, y];
        }
      });
    }
    T.nc[sel] = "hub"; T.sub[sel] = evText(ev);
    if (side.length) {
      T.tx.push({ x: 0, y: T.H + 12, w, c: "ch-h", h: head("Touched without a delivery", side.length) });
      T.H = flow(side, 0, T.H + 38, w, 46, tight ? (w - 8) / 2 : 200, set) + 6;
    }
    T.H += 8;
    tray(T, w, K, tw, "Not reached within two steps");
    if (!tight) for (const e of trade) for (const r of e.links) T.lc["l" + r.i] = "on " + tone(e) + (r.guess ? " g" : "");
    return T;
  }
  const headline = (r, K) => K.nm(r.from) + " " + KIND[r.kind] + " " + K.nm(r.to);

  const pure = { chainMap, findCompanies, groups, effects, word, reason, summary, sureText, routes, examples, reach, scenarioQuestion, layWhole, layCompany, layEvent, EVENTS };
  if (typeof module !== "undefined" && module.exports) module.exports = pure;
  if (typeof document === "undefined" || !document.getElementById("panel-chain")) return;

  /* ================= the page ================= */

  const panel = $("panel-chain"), MO = M.scope();
  /* kept while the page is open: the view and what was chosen in it */
  const S = { view: "company", sel: "", ev: "", conf: false };
  const R = { q: "", sort: "name", open: new Set(), why: false };
  let DATA = null, seen = "", busy = false, entered = false;
  const CAVEAT = "This shows who is connected, not how much it would cost them: the map holds no amounts. \u201cConfirmed\u201d is about the relation; which way it goes is reasoned from it.";
  const all = (el, q) => [...el.querySelectorAll(q)];

  TABS.push("chain");
  $("tab-chain").addEventListener("click", () => showTab("chain"));
  window.addEventListener("tabshown", (e) => { if (e.detail === "chain") load(); else MO.tip(""); });

  /* Read again each time the tab opens: the file and your list of companies change
     elsewhere. The page is rebuilt only when the answer is different. */
  async function load() {
    if (busy) return;
    busy = true;
    if (!DATA) message('<p role="status">Loading the map\u2026</p>');
    let error = "", fresh = false;
    try {
      const d = await api("/api/chain"), text = JSON.stringify(d);
      fresh = text !== seen; DATA = d; seen = text;
    } catch (err) { error = err.message || "the server did not answer"; }
    busy = false;
    if (fresh) { R.open.clear(); mount(); }
    if (error && !DATA) {
      message('<p role="alert"><b>The map could not be loaded.</b> ' + esc(error) + '</p><button type="button" class="btn">Try again</button>');
      panel.querySelector(".btn").onclick = load;
    }
    const old = panel.querySelector(".ch-old");
    if (old) { old.hidden = !error; old.textContent = error ? "The map could not be read again (" + error + "). This is the one loaded earlier." : ""; }
  }
  function message(html, extra) {
    MO.restart();
    panel.innerHTML = '<section class="card ch-head"><div class="ch-top"><h2 class="ch-title">Supply chain</h2></div>' + (extra || "") + '<div class="ch-msg">' + html + "</div></section>";
  }

  /* what the server left out of the file, and why */
  function problemsHtml(list) {
    if (!list || !list.length) return "";
    if (/^the file /.test(list[0])) return '<div class="ch-problems">' + esc(list[0][0].toUpperCase() + list[0].slice(1)) + "</div>";
    return '<details class="ch-problems"' + (list.length < 4 ? " open" : "") + "><summary>" + pl(list.length, "line") + " in the file " + (list.length === 1 ? "was" : "were") + " skipped</summary><ul>" + list.map((p) => "<li>" + esc(p) + "</li>").join("") + "</ul></details>";
  }

  /* ---------- a stage where the same boxes and lines move between layouts ---------- */
  function scene(host) {
    const NS = "http://www.w3.org/2000/svg", svg = host.appendChild(document.createElementNS(NS, "svg")), N = new Map(), L = new Map();
    let run = 0, H = 0;
    svg.setAttribute("aria-hidden", "true");
    const put = (n) => { n.el.style.transform = "translate(" + n.x + "px," + n.y + "px)"; n.el.style.width = n.w + "px"; n.el.style.height = n.h + "px"; };
    const ink = (l) => l.el.setAttribute("d", "M" + l.p[0] + " " + l.p[1] + "C" + l.p.slice(2).join(" "));
    /* lines of different shape get the same number of points, the spare ones resting at the end */
    const pad = (p, n) => { p = p.slice(); while (p.length < n) { const [x, y] = p.slice(-2); p.push(x, y, x, y, x, y); } return p; };
    const mix = (a, b, k) => (k === 1 ? b : a + (b - a) * k);
    return {
      N, L,
      node(id, el) { host.append(el); N.set(id, { el }); },
      line(id) { const el = svg.appendChild(document.createElementNS(NS, "path")); L.set(id, { el }); },
      to(T, anim) {
        const me = ++run, A = [], B = [], h0 = H;
        for (const [id, n] of N) {
          const t = T.n[id];
          n.el.hidden = !t;
          if (!t) { n.w = 0; continue; }
          A.push([n, n.w ? { x: n.x, y: n.y, w: n.w, h: n.h } : t, t, !n.w]);
        }
        for (const [id, l] of L) { const t = T.l[id]; if (!t) continue; const f = l.p || t, n = Math.max(f.length, t.length); B.push([l, pad(f, n), pad(t, n)]); }
        const step = (k) => {
          if (me !== run) return;                                  // a newer layout took over; it starts from where this one got to
          for (const [n, f, t] of A) { for (const c of ["x", "y", "w", "h"]) n[c] = mix(f[c], t[c], k); put(n); }
          for (const [l, f, t] of B) { l.p = t.map((v, i) => mix(f[i], v, k)); ink(l); }
          H = mix(h0, T.H, k); host.style.height = H + "px";
        };
        if (!anim) return step(1);
        for (const [n, , , fresh] of A) if (fresh) MO.play(n.el, [{ opacity: 0 }, { opacity: 1 }], { duration: 450, delay: 420 });
        MO.tween(step, { duration: 750, ease: "inout" });
      },
    };
  }
  let pen;
  const textW = (s, font) => { pen = pen || document.createElement("canvas").getContext("2d"); pen.font = font + " " + getComputedStyle(document.body).fontFamily; return Math.ceil(pen.measureText(s).width); };
  /* replaces the html of a part and gives the focus back to the same control; false when nothing changed */
  function fill(host, html) {
    if (host._h === html) return false;
    const a = document.activeElement, key = host.contains(a) ? a.dataset.k || (a.dataset.pick ? "pick:" + a.dataset.pick : "") : "";
    host.innerHTML = host._h = html;
    if (key) {
      const b = all(host, "[data-k],[data-pick]").find((x) => x.dataset.k === key || "pick:" + x.dataset.pick === key);
      if (b) b.focus({ preventScroll: true });
    }
    return true;
  }

  /* ---------- the screen for one answer of the server ---------- */
  function mount() {
    if (!DATA.relations.length)
      return message("<p><b>No relations yet.</b> The map is read from <code>data/chain/relations.json</code>, which is collected from public sources with a link for every confirmed claim. Claude Code can write it for you: the command is in the README, under Setup, step 6. The Analyst only reads.</p>", problemsHtml(DATA.problems));
    MO.restart();
    const K = chainMap(DATA), { nm } = K, signal = MO.signal;
    K.conf = S.conf;
    if (!K.E[S.sel]) S.sel = K.first;

    /* ---- pieces of html ---- */
    const dot = (t) => (K.mine(t) ? '<i class="ch-dot" title="in your app"></i>' : "");
    const chip = (g) => '<span class="ch-st' + (g ? " g" : "") + '">' + (g ? "guess" : "confirmed") + "</span>";
    const co = (t) => '<button type="button" class="ch-co" data-pick="' + esc(t) + '">' + esc(nm(t)) + dot(t) + "</button>";
    const source = (s) => {
      const label = esc([s.title || s.publisher || s.url, s.publisher && s.title ? s.publisher : "", s.date].filter(Boolean).join(" \u00b7 "));
      return "<li>" + (/^https?:\/\//.test(s.url || "") ? '<a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer">' + label + "</a>" : label) + (s.quote ? "<q>" + esc(s.quote) + "</q>" : "") + "</li>";
    };
    /* top: the relation's own words, unless the row above already says them */
    const proof = (r, top) => '<div class="ch-proof">' + top +
      (r.note ? '<p class="ch-dim">' + (r.guess ? "Why a guess: " : "Note: ") + esc(r.note) + "</p>" : "") +
      (r.sources.length ? "<ul>" + r.sources.map(source).join("") + "</ul>" : '<p class="ch-dim">No source for this one, only the reason above.</p>') +
      (r.checked ? '<p class="ch-dim">Checked ' + esc(r.checked) + "</p>" : "") + "</div>";
    const titled = (r) => proof(r, "<h3>" + esc(headline(r, K)) + " " + chip(r.guess) + "</h3><p>" + esc(r.what) + "</p>");
    const srcBtn = (rs) => '<button type="button" class="ch-src" data-k="p' + rs.map((r) => r.i).join() + '" data-proof="' + rs.map((r) => r.i).join() + '" aria-label="' + esc("Source: " + rs.map((r) => headline(r, K)).join(", then ")) + '">' + (rs.length > 1 ? rs.length + " sources" : rs[0].sources.length ? "Source" : "Reason") + "</button>";
    /* one relation, or one effect with its reason, as a line of text with its source */
    const relLine = (x) => "<li>" + '<span class="ch-li">' + co(x.o) + '<span class="ch-dim">' + esc(x.tag) + "</span></span>" + (x.guess ? chip(true) : "") + srcBtn([x.r]) + "</li>";
    const effLine = (e) => '<li class="' + tone(e) + '"><span class="ch-li">' + co(e.o) + '<b class="ch-w">' + word(e, S.ev) + '</b><span class="ch-dim">' +
      (e.vias.length ? "via " + esc(nm(e.vias[0])) + (e.vias.length > 1 ? " +" + (e.vias.length - 1) : "") : esc(e.path[0].short || { competes: "competitor", partner: "partner", invests: "investment" }[e.path[0].kind] || "")) + "</span></span>" +
      (e.guess ? chip(true) : "") + srcBtn(e.path) + '</li><li class="ch-why">' + esc(reason(e, S.sel, S.ev, K)) + "</li>";
    const seg = (label, attr, now, list) => '<div class="ch-seg" role="group" aria-label="' + esc(label) + '">' + list.map(([k, l]) => '<button type="button" data-' + attr + '="' + k + '" data-k="' + attr + k + '" aria-pressed="' + (now === k) + '">' + l + "</button>").join("") + "</div>";

    /* ---- the frame ---- */
    const sure = K.ALL.filter((r) => !r.guess).length;
    panel.innerHTML = '<section class="card ch-head"><div class="ch-top"><h2 class="ch-title">Supply chain</h2><div class="ch-controls">' +
      '<div class="ch-find"><input type="search" class="ch-filter" placeholder="Find a company" aria-label="Find a company by name or ticker" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="ch-find-list"><div class="search-list" id="ch-find-list" role="listbox" hidden></div></div>' +
      seg("View", "view", S.view, [["whole", "Whole chain"], ["company", "Company"], ["table", "Relations"]]) +
      '<label class="ch-check"><input type="checkbox"' + (S.conf ? " checked" : "") + '> Confirmed only</label><button type="button" class="btn ch-conn" data-conn>How are two connected?</button></div></div>' +
      '<div class="ch-sub"><span class="ch-hint"></span> ' + sure + " confirmed \u00b7 " + pl(K.ALL.length - sure, "guess", "guesses") + (DATA.updated ? " \u00b7 collected " + esc(DATA.updated) : "") + "</div>" +
      '<div class="ch-problems ch-old" role="status" hidden></div>' + problemsHtml(DATA.problems) + "</section>" +
      '<section class="card ch-main"><div class="ch-bar"></div><p class="ch-sum" role="status"></p><p class="ch-under"></p><div class="ch-scene"></div><div class="ch-foot"></div></section>';
    const [hint, card, bar, sum, under, host, foot] = [".ch-hint", ".ch-main", ".ch-bar", ".ch-sum", ".ch-under", ".ch-scene", ".ch-foot"].map((q) => panel.querySelector(q));
    const sc = scene(host), tx = host.appendChild(document.createElement("div")), W = () => host.clientWidth;
    tx.className = "ch-tx";
    for (const t of K.names) sc.node(t, MO.el('<button type="button" class="ch-node" data-pick="' + esc(t) + '" data-o="' + esc(t) + '"><b><span>' + esc(nm(t)) + "</span>" + dot(t) + "</b><small></small></button>"));
    for (const r of K.ALL) { sc.line("l" + r.i); sc.node("r" + r.i, MO.el('<div class="ch-row"></div>')); }

    const set = (o) => {
      Object.assign(S, o); K.conf = S.conf;
      all(panel, "[data-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === S.view)));
      draw(true);
    };
    /* a company far down the page goes to the middle of the picture, so the page goes there too */
    const pick = (t) => {
      if (!K.E[t]) return;
      set({ sel: t, view: "company" });
      if (card.getBoundingClientRect().top < 0) card.scrollIntoView({ block: "start", behavior: MO.still() ? "auto" : "smooth" });
    };

    /* ---- the list of relations: each company, its line to every row it starts; rows are measured, so this one is laid out here ---- */
    function layTable(w) {
      const T = blank(), q = R.q.trim().toLowerCase(), tight = w < 760, x = tight ? 22 : 210;
      const list = K.rels().filter((r) => !q || (r.from + " " + r.to + " " + K.full(r.from) + " " + K.full(r.to) + " " + r.what).toLowerCase().includes(q));
      const by = K.names.map((t) => [t, list.filter((r) => r.from === t)]).filter((g) => g[1].length);
      if (R.sort === "count") by.sort((a, b) => b[1].length - a[1].length);
      let y = 0;
      for (const [t, rows] of by) {
        T.n[t] = { x: 0, y, w: 150, h: 34 };
        if (tight) y += 40;
        for (const r of rows) {
          const id = "r" + r.i, el = sc.N.get(id).el, on = R.open.has(r.i), s = r.sources[0];
          el.style.width = w - x + "px"; el.hidden = false;
          fill(el, '<div class="ch-row-a"><span class="k">' + KIND[r.kind] + "</span>" + co(r.to) + '<span class="w">' + esc(r.what) + "</span>" + chip(r.guess) + '<button type="button" class="ch-src" data-row="' + r.i + '" data-k="row" aria-expanded="' + on + '">' +
            esc(s ? s.publisher || s.title || "Source" : "Reason") + (r.sources.length > 1 ? " +" + (r.sources.length - 1) : "") + "</button></div>" + (on ? '<div class="ch-more">' + proof(r, "") + "</div>" : ""));
          const h = [...el.children].reduce((a, c) => a + c.offsetHeight, 0) + 1, mid = Math.min(17, h / 2);
          T.n[id] = { x, y, w: w - x, h };
          T.l["l" + r.i] = tight ? down(9, T.n[t].y + 34, x - 2, y + mid) : across(150, T.n[t].y + 17, x - 4, y + mid);
          T.lc["l" + r.i] = "on" + (r.guess ? " g" : "");
          y += h + 4;
        }
        y += 14;
      }
      T.H = y;
      if (!by.length) { T.tx.push({ x: 0, y: 0, w, c: "ch-none", h: q ? "Nothing matches." : "None confirmed." }); T.H = 30; }
      tray(T, w, K, textW, q ? "No match as the giving side" : "Only on the receiving end, or without relations");
      sum.textContent = pl(list.length, "relation") + (q ? (list.length === 1 ? " matches" : " match") : "") + ", each with its source or the reason for the guess.";
      return T;
    }

    /* ---- one draw for every view ---- */
    function draw(anim) {
      const w = W();
      if (!w) return;                                              // hidden; the observer draws it when it has a width again
      const v = S.view === "company" && S.ev ? "event" : S.view, name = nm(S.sel), g = groups(S.sel, K.rels(), K), eff = effects(S.sel, S.ev, K.rels(), 2, K), has = g.sup.concat(g.cus, g.riv, g.tie);
      hint.textContent = { whole: "From the first machine to the finished product. Click a company and the boxes rearrange around it.", company: "Suppliers on the left, customers on the right. Click a company to put it in the middle.",
        table: "Every relation, grouped by the company it starts from, with its source." }[S.view];
      fill(bar, S.view === "company"
        ? '<div class="ch-ev"><span>What if <b>' + esc(name) + "</b></span>" + seg("What happens to " + name, "ev", S.ev, [["", "nothing happens"]].concat(EVENTS)) + "</div>" + (K.mine(S.sel) ? '<button type="button" class="btn ch-open" data-k="open" data-open="' + esc(S.sel) + '">Open ' + esc(name) + "\u2019s page</button>" : "")
        : S.view === "table" ? '<input type="search" class="ch-filter" data-k="q" placeholder="Filter relations" aria-label="Filter relations">' + seg("Order", "sort", R.sort, [["name", "By name"], ["count", "Most relations first"]])
        : w >= 1000 ? "<span>These are the lines of <b>" + esc(name) + "</b>. Point at another company to see its own.</span>" : "<span>Marked: everyone who works or competes with <b>" + esc(name) + "</b>.</span>");
      const box = bar.querySelector("input");
      if (box && box.value !== R.q) box.value = R.q;

      const T = v === "whole" ? layWhole(K, S.sel, w) : v === "company" ? layCompany(K, S.sel, w, textW) : v === "event" ? layEvent(K, S.sel, w, textW, S.ev) : layTable(w);
      if (v === "event") sum.textContent = summary(S.sel, S.ev, eff, K);
      if (v === "whole") sum.textContent = K.layers.length ? pl(K.names.length - K.noLayer.length, "company", "companies") + " in " + pl(K.layers.length, "stage") + "." : "No company on the map has a stage yet.";
      if (v === "company") sum.textContent = has.length ? name + " buys from " + g.sup.length + " and sells to " + g.cus.length + ". Along the whole chain it depends on " + pl(reach(S.sel, K.rels(), true).size, "company", "companies") + ", and its goods reach " + reach(S.sel, K.rels(), false).size + "."
        : K.conf && K.linked.includes(S.sel) ? "No confirmed relations for " + name + "; what the map has on it are guesses." : "No relations recorded for " + name + ".";
      under.textContent = v === "event" ? sureText(eff, K) : v === "company" && w >= 760 && g.sup.length + g.cus.length ? "Goods move left to right, money comes back the other way. Click a label on a line for its source." : "";

      for (const t of K.names) { const el = sc.N.get(t).el; el.className = "ch-node " + (T.nc[t] || ""); el.lastChild.textContent = T.sub[t] || ""; }
      for (const r of K.ALL) {
        const id = "l" + r.i;
        sc.L.get(id).el.setAttribute("class", "ch-line " + (T.lc[id] || "none"));
        if (!T.l[id] && T.n[r.from] && T.n[r.to]) T.l[id] = join(T.n[r.from], T.n[r.to]);
      }
      const html = T.tx.map((t) => '<div class="' + t.c + '" style="left:' + t.x + "px;top:" + t.y + "px;width:" + t.w + 'px">' + t.h + "</div>").join("");
      if (fill(tx, html) && anim) MO.play(tx, [{ opacity: 0 }, { opacity: 0, offset: .45 }, { opacity: 1 }], { duration: 950 });
      /* Tab follows the picture, not the alphabet; moveBefore keeps focus and running animations */
      if (host.moveBefore) for (const id of Object.keys(T.n)) host.moveBefore(sc.N.get(id).el, tx);

      const lines = v === "event" ? eff.map(effLine) : v === "company" ? has.map(relLine) : [];
      fill(foot, '<div class="ch-key"><span><i></i>confirmed</span><span><i class="g"></i>guess</span><span><b class="ch-dot"></b>in your app</span>' +
        (v === "event" ? '<span><i class="up"></i>gains</span><span><i class="dn"></i>loses</span><span><i class="op"></i>either way</span></div><p class="ch-dim">' + CAVEAT + "</p>" : "</div>") +
        (lines.length ? '<details class="ch-whys"' + (R.why ? " open" : "") + '><summary data-k="why">Reasons and sources, line by line <span>' + lines.length + '</span></summary><ul class="ch-ul">' + lines.join("") + "</ul></details>" : "") +
        (S.view === "company" ? '<div class="ch-ask"><span>Ask the Analyst about ' + esc(name) + ':</span><button type="button" class="btn" data-ask="down" data-k="askd">If it disappoints\u2026</button><button type="button" class="btn" data-ask="up" data-k="asku">If it surprises\u2026</button><span class="ch-dim">Fills the text box; you press send.</span></div>' : ""));
      host.dataset.v = v;
      hot("");
      sc.to(T, anim);
    }

    /* ---- pointing at a company keeps its own lines and dims the rest ---- */
    function tipFor(t) {
      const e = S.view === "company" ? effects(S.sel, S.ev, K.rels(), 2, K).find((x) => x.o === t) : null;
      const rs = K.rels().filter((r) => (r.from === t && r.to === S.sel) || (r.to === t && r.from === S.sel)), say = e ? [reason(e, S.sel, S.ev, K)] : rs.map((r) => r.what);
      return "<b>" + esc(K.full(t)) + "</b> " + (K.full(t) === t ? "" : esc(t)) + "<br>" + esc(K.layer(t)) + (say.length ? "<br>" + say.map(esc).join("<br>") + "<br>" + ((e ? e.guess : rs.some((r) => r.guess)) ? "Holds a guess" : "Confirmed") : "") + (t === S.sel ? "" : "<br>Click to put it in the middle");
    }
    function hot(t, at) {
      const v = host.dataset.v, own = K.rels().filter((r) => r.from === t || r.to === t), near = new Set(own.flatMap((r) => [r.from, r.to])), go = !!t && v !== "table" && (v === "whole" || t !== S.sel);
      host.classList.toggle("hot", go);
      for (const r of K.ALL) { const c = sc.L.get("l" + r.i).el.classList; c.toggle("hit", go && own.includes(r) && (v === "whole" ? W() >= 1000 : !c.contains("none"))); }
      for (const x of K.names) sc.N.get(x).el.classList.toggle("near", go && (v === "whole" ? near.has(x) || x === t : x === t || x === S.sel));
      if (!go || !at) return MO.tip("");
      const b = at.getBoundingClientRect();
      MO.tip(tipFor(t), b.left + b.width / 2, b.top);
    }
    const over = (e) => {
      const x = e.target.closest("[data-o]");
      if (e.type === "focusin" && !(x && x.matches(":focus-visible"))) return;                  // a mouse click also focuses; the pointer already said it
      hot(x ? x.dataset.o : "", x);
    };
    host.addEventListener("mouseover", over);
    host.addEventListener("focusin", over);
    host.addEventListener("mouseleave", () => hot(""));
    host.addEventListener("focusout", (e) => { if (!host.contains(e.relatedTarget)) hot(""); });

    /* ---- windows, each from its button ---- */
    const winGo = (w) => w.win.addEventListener("click", (e) => {
      const b = e.target.closest("[data-pick],[data-open]");
      if (!b) return;
      w.close();
      if (b.dataset.open) openCompany(b.dataset.open, "chain"); else pick(b.dataset.pick);
    });
    function openProof(from, rs) {
      MO.tip("");
      const ts = [...new Set(rs.flatMap((r) => [r.from, r.to]))];
      winGo(MO.modal(from, rs.length > 1 ? "The way, step by step" : headline(rs[0], K), (rs.length > 1 ? rs.map(titled).join("") : proof(rs[0], "<p>" + esc(rs[0].what) + " " + chip(rs[0].guess) + "</p>")) + '<p class="ch-win-go">' +
        ts.filter((t) => t !== S.sel || S.view !== "company").map((t) => '<button type="button" class="btn" data-pick="' + esc(t) + '">Put ' + esc(nm(t)) + " in the middle</button>").join("") +
        ts.filter(K.mine).map((t) => '<button type="button" class="btn" data-open="' + esc(t) + '">Open ' + esc(nm(t)) + "\u2019s page</button>").join("") + "</p>", { cls: "ch-win" }));
    }
    function openConn(from) {
      const tries = examples(K.linked.filter(K.mine), K.rels());
      let [a, b] = tries[0] || [S.sel, K.linked.find((t) => t !== S.sel)];
      if (!K.linked.includes(a)) a = K.linked.find((t) => t !== b);
      const body = MO.modal(from, "How are two companies connected?", '<div class="ch-conn-body"></div>', { cls: "ch-win wide" }).win.querySelector(".ch-conn-body");
      const opt = (v) => K.linked.map((t) => '<option value="' + esc(t) + '"' + (t === v ? " selected" : "") + ">" + esc(nm(t)) + "</option>").join("");
      const hop = (p, s) => {
        const r = s.r, what = r.kind === "supplies" ? r.short || "supplies" : r.kind === "partner" ? "partners" : "invests in";
        return '<button type="button" class="ch-hop' + (r.guess ? " g" : "") + '" data-hop="' + r.i + '" aria-expanded="false" title="' + esc(headline(r, K)) + '"><span>' + esc(what) + (r.guess ? " (guess)" : "") + "</span><i>" + (r.kind === "partner" ? "\u2014" : r.from === p.t ? "\u2192" : "\u2190") + "</i></button>";
      };
      const show = () => {
        const ways = routes(a, b, K.rels());
        fill(body, '<div class="ch-conn-top"><select data-k="a" aria-label="First company">' + opt(a) + '</select><span>and</span><select data-k="b" aria-label="Second company">' + opt(b) + "</select>" +
          tries.map(([x, y]) => '<button type="button" class="btn" data-k="t' + esc(x) + '" data-a="' + esc(x) + '" data-b="' + esc(y) + '">' + esc(nm(x)) + " and " + esc(nm(y)) + "</button>").join("") + "</div>" +
          (a === b ? "<p>Choose two different companies.</p>" : ways.slice(0, 4).map((p) => '<div class="ch-route">' + p.map((s, j) => (j ? hop(p[j - 1], s) : "") + '<span class="ch-stop">' + esc(nm(s.t)) + dot(s.t) + "</span>").join("") + "</div>").join("") ||
            "<p>No connection on the map" + (K.conf ? " through confirmed relations" : "") + ".</p>") +
          '<p class="ch-dim">The arrow points from the seller to the buyer, or from the investor to the company. Click a link for its source. Rivalry does not count as a connection.' + (ways.length > 4 ? " " + (ways.length - 4) + " more of the same length." : "") + '</p><div class="ch-hopbox" aria-live="polite"></div>');
        MO.enter(all(body, ".ch-route"), { gap: 90, frames: [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }] });
      };
      body.addEventListener("change", (e) => { if (e.target.dataset.k === "a") a = e.target.value; else b = e.target.value; show(); });
      body.addEventListener("click", (e) => {
        const t = e.target.closest("[data-a]"), h = e.target.closest("[data-hop]");
        if (t) { a = t.dataset.a; b = t.dataset.b; show(); }
        if (!h) return;
        all(body, ".ch-hop").forEach((x) => x.setAttribute("aria-expanded", String(x === h)));
        const out = body.querySelector(".ch-hopbox");
        out.innerHTML = titled(K.ALL[h.dataset.hop]);
        MO.play(out, [{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }], { duration: 400 });
      });
      show();
    }
    /* The question goes into the Analyst's own text box; sending it stays with you. */
    function ask(dir) {
      const q = scenarioQuestion(K.full(S.sel), S.sel, dir);
      if (typeof window.analystAsk === "function") window.analystAsk(q);
      const box = document.querySelector("#analyst textarea");
      if (!box || box.value !== q) MO.toast("The Analyst is busy with another answer. Try again when it is done.");
    }

    /* ---- controls ---- */
    panel.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      const d = b.dataset;
      if (d.view) set({ view: d.view });
      else if ("ev" in d) set({ ev: d.ev });
      else if (d.sort) { R.sort = d.sort; draw(true); }
      else if (d.row) { const i = +d.row; if (!R.open.delete(i)) R.open.add(i); draw(true); }
      else if (d.proof) openProof(b, d.proof.split(",").map((i) => K.ALL[i]));
      else if (d.open) openCompany(d.open, "chain");
      else if (d.ask) ask(d.ask);
      else if ("conn" in d) openConn(b);
      else if (d.pick) pick(d.pick);
    }, { signal });
    panel.querySelector(".ch-check input").addEventListener("change", (e) => set({ conf: e.target.checked }));
    bar.addEventListener("input", (e) => { if (e.target.dataset.k === "q") { R.q = e.target.value; draw(true); } });
    foot.addEventListener("toggle", (e) => { if (e.target.isConnected) R.why = e.target.open; }, true);
    wireFind(K, pick);
    let width = W();
    const ro = new ResizeObserver(() => { const w = W(); if (w && Math.abs(w - width) > 1) { width = w; draw(false); } });
    ro.observe(host);
    signal.addEventListener("abort", () => ro.disconnect());

    /* the entrance, once: the boxes stand in their stages, then fly around your company */
    if (!entered && S.view === "company" && !MO.calm()) { S.view = "whole"; draw(false); S.view = "company"; draw(true); }
    else draw(false);
    entered = true;
  }

  /* The company search: a list under the box, by mouse or by arrows and Enter. */
  function wireFind(K, pick) {
    const input = panel.querySelector(".ch-find input"), list = $("ch-find-list");
    let found = [], at = -1;
    const open = (on) => { list.hidden = !on; input.setAttribute("aria-expanded", String(on)); if (!on) input.removeAttribute("aria-activedescendant"); };
    const mark = () => {
      all(list, ".search-item").forEach((b, i) => { b.classList.toggle("on", i === at); b.setAttribute("aria-selected", String(i === at)); if (i === at) b.scrollIntoView({ block: "nearest" }); });
      if (at >= 0) input.setAttribute("aria-activedescendant", "ch-find-" + at); else input.removeAttribute("aria-activedescendant");
    };
    const seek = () => {
      found = findCompanies(K, input.value);
      at = input.value.trim() && found.length ? 0 : -1;
      list.innerHTML = found.map((t, i) => '<button type="button" tabindex="-1" role="option" class="search-item" id="ch-find-' + i + '" data-find="' + esc(t) + '"><span class="tkr">' + esc(t) + '</span><span class="sn">' + esc(K.full(t)) + '</span><span class="sc">' + (K.mine(t) ? "in your app" : "") + "</span></button>").join("") || '<p class="ch-find-none">Not on the map.</p>';
      open(true); list.scrollTop = 0; mark();
    };
    const take = (t) => { input.value = ""; input.blur(); open(false); pick(t); };
    input.addEventListener("focus", seek);
    input.addEventListener("click", () => { if (list.hidden) seek(); });
    input.addEventListener("input", seek);
    input.addEventListener("blur", () => open(false));
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (list.hidden) seek();
        if (!found.length) return;
        const d = e.key === "ArrowDown" ? 1 : -1;
        at = at < 0 ? (d > 0 ? 0 : found.length - 1) : (at + d + found.length) % found.length;
        mark();
      } else if (e.key === "Enter" && !list.hidden && found[at]) { e.preventDefault(); take(found[at]); }
      else if (e.key === "Escape") { input.value = ""; open(false); }
    });
    list.addEventListener("mousedown", (e) => e.preventDefault());   // keep the caret, so the click still finds the list open
    list.addEventListener("click", (e) => { const b = e.target.closest("[data-find]"); if (b) take(b.dataset.find); });
  }
})();
