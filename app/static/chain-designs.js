"use strict";

/* The eight numbered versions of the supply-chain screen, to be tried side by side.
   1-3 show one company, 4-6 the whole chain, 7-8 every relation. chain.js owns the
   header, the data and the selected company; it calls ChainDesigns.draw(host, n, ctx)
   with ctx = { entities, layers, relations, rows, selected, still, jump, esc, name, pick }.

   Pure functions first (scripts/test_chain_designs.js checks them), the drawing below.
   To drop a version: delete its line in VERSIONS, its function and its block in
   chain-designs.css. Loaded before chain.js. */

(function () {
  /* ---------- pure ---------- */

  const VERSIONS = [
    { n: 1, view: "company", name: "Left to right", hint: "Suppliers on the left, customers on the right. Click a company to put it in the middle." },
    { n: 2, view: "company", name: "Four questions", hint: "Each frame answers one question. Click a company to read the reason and its source." },
    { n: 3, view: "company", name: "Who feels it", hint: "Pick what happened and see which companies are one and two steps away." },
    { n: 4, view: "whole", name: "Stages", hint: "From the first machine to the finished product. Click a company to light up its suppliers and customers." },
    { n: 5, view: "whole", name: "River", hint: "Every delivery at once. Point at a company to follow its whole route; click to keep it." },
    { n: 6, view: "whole", name: "Connection", hint: "Choose two companies and see the shortest way from one to the other." },
    { n: 7, view: "table", name: "By company", hint: "One section per company with all its relations. Click a name for the reason and its source." },
    { n: 8, view: "table", name: "List", hint: "Choose a company on the left; click a relation for its source." },
  ];

  const isGuess = (r) => r.status !== "confirmed";

  /* Everything one company has to do with the rest, in four groups: sup(pliers),
     cus(tomers), riv(als) and tie (stakes and partnerships). `o` is the other company. */
  function groups(ticker, relations, entities, name) {
    const g = { sup: [], cus: [], riv: [], tie: [] }, mine = (t) => (entities[t] && entities[t].in_app ? 1 : 0);
    for (const r of relations) {
      if (r.from !== ticker && r.to !== ticker) continue;
      const out = r.from === ticker, x = { r, o: out ? r.to : r.from, guess: isGuess(r), tag: "" };
      if (r.kind === "supplies") { x.tag = r.short || ""; g[out ? "cus" : "sup"].push(x); }
      else if (r.kind === "competes") g.riv.push(x);
      else { x.tag = r.kind === "partner" ? "partner" : out ? name(ticker) + " invests in it" : "invests in " + name(ticker); g.tie.push(x); }
    }
    for (const k of Object.keys(g)) g[k].sort((a, b) => a.guess - b.guess || mine(b.o) - mine(a.o) || name(a.o).localeCompare(name(b.o)));
    return g;
  }

  /* Who is one and two deliveries away: up = the suppliers (it buys less), otherwise the
     customers (it cannot deliver). A company counts once, at its nearest step, and is a
     guess when every way to it holds a guess. */
  function ripple(ticker, relations, up) {
    const next = (t) => relations.filter((r) => r.kind === "supplies" && (up ? r.to : r.from) === t)
      .map((r) => ({ o: up ? r.from : r.to, tag: r.short || "", guess: isGuess(r), via: t }));
    const once = (list, not) => {
      const m = new Map();
      for (const x of list) {
        if (not.has(x.o)) continue;
        const had = m.get(x.o);
        if (!had) m.set(x.o, { o: x.o, tag: x.tag, guess: x.guess, vias: [x.via] });
        else { if (!had.vias.includes(x.via)) had.vias.push(x.via); had.guess = had.guess && x.guess; }
      }
      return [...m.values()];
    };
    const one = once(next(ticker), new Set([ticker]));
    const two = once(one.flatMap((a) => next(a.o).map((x) => Object.assign(x, { guess: x.guess || a.guess }))), new Set([ticker, ...one.map((x) => x.o)]));
    return { one, two };
  }

  /* All shortest ways between two companies, as [{t}, {t, r}, ...]. Rivalry is not a
     connection; of two relations between the same pair the delivery is shown. */
  function routes(from, to, relations) {
    if (from === to) return [];
    const near = (t) => relations.filter((r) => r.kind !== "competes" && (r.from === t || r.to === t))
      .sort((a, b) => (b.kind === "supplies") - (a.kind === "supplies")).map((r) => ({ r, o: r.from === t ? r.to : r.from }));
    const seen = new Set([from]);
    let level = [[{ t: from }]];
    while (level.length) {
      const next = [], now = new Set();
      for (const p of level) {
        const done = new Set();
        for (const { r, o } of near(p[p.length - 1].t)) if (!seen.has(o) && !done.has(o)) { done.add(o); now.add(o); next.push(p.concat({ t: o, r })); }
      }
      const found = next.filter((p) => p[p.length - 1].t === to);
      if (found.length) return found;
      now.forEach((t) => seen.add(t));
      level = next;
    }
    return [];
  }

  /* Up to three pairs worth trying: your own companies that are connected only through others. */
  function examples(tickers, relations) {
    const out = [];
    for (const a of tickers) {
      if (out.length === 3) break;
      const b = tickers.find((t) => t !== a && !out.some((p) => p.includes(t)) && (routes(a, t, relations)[0] || []).length > 2);
      if (b && !out.some((p) => p.includes(a))) out.push([a, b]);
    }
    return out;
  }

  /* Everyone up or down the deliveries from one company, and the deliveries on the way. */
  function reach(ticker, links, up) {
    const a = up ? "to" : "from", b = up ? "from" : "to", seen = new Set([ticker]), used = new Set(), queue = [ticker];
    while (queue.length) {
      const t = queue.shift();
      links.forEach((r, i) => { if (r[a] === t) { used.add(i); if (!seen.has(r[b])) { seen.add(r[b]); queue.push(r[b]); } } });
    }
    seen.delete(ticker);
    return { seen, used };
  }

  const pure = { VERSIONS, groups, ripple, routes, examples, reach };
  if (typeof module !== "undefined" && module.exports) module.exports = pure;
  if (typeof document === "undefined") return;

  /* ---------- drawing ---------- */

  const ROLE = { sup: "Buys from", cus: "Sells to", riv: "Competes with", tie: "Tied to" };
  const KEY = '<div class="cv-key"><span><i></i>confirmed</span><span><i class="d"></i>guess</span><span><b class="cv-dot"></b> in your app</span></div>';
  const PLAIN = {
    equipment: "Machines that make and test chips", foundry: "Factories that print the chips", memory: "Memory the chips cannot work without",
    chips: "Designers of the AI processors", network: "Cables, lasers and switches between them", power: "Electricity and cooling",
    systems: "Assembly into servers and racks", cloud: "Data centres that rent out computing", apps: "Companies that train and sell AI",
  };
  let C = null;                                                  // the ctx of the current draw
  const T = { open: {}, less: true, stages: new Set(), from: "", to: "", only: "all" };   // what was unfolded or chosen, kept between draws

  const esc = (s) => C.esc(s), nm = (t) => esc(C.name(t));
  const mine = (t) => !!(C.entities[t] && C.entities[t].in_app);
  const dot = (t) => (mine(t) ? '<i class="cv-dot" title="in your app"></i>' : "");
  const layerName = (t) => { const l = C.layers.find((x) => x.id === (C.entities[t] || {}).layer); return l ? l.name : ""; };
  const grp = (t) => groups(t, C.relations, C.entities, C.name);
  const connected = () => Object.keys(C.entities).filter((t) => C.relations.some((r) => r.from === t || r.to === t)).sort((a, b) => C.name(a).localeCompare(C.name(b)));
  const guessTag = (x) => (x.guess ? '<span class="cv-g">guess</span>' : "");
  const chip = (x, k, i) => '<button type="button" class="cv-chip ' + k + (x.guess ? " guess" : "") + '" data-t="' + esc(x.o) + '" data-k="' + k + '" data-i="' + i + '">' + dot(x.o) + "<b>" + nm(x.o) + "</b>" +
    (x.tag ? "<small>" + esc(x.tag) + "</small>" : "") + guessTag(x) + "</button>";
  const chips = (list, k, none) => '<div class="cv-chips">' + (list.map((x, i) => chip(x, k, i)).join("") || '<span class="cv-none">' + none + "</span>") + "</div>";
  const mix = (g, unit) => '<span class="cv-mix" aria-hidden="true">' + Object.keys(g).filter((k) => g[k].length).map((k) => '<i class="' + k + '" style="width:' + g[k].length * unit + 'px"></i>').join("") + "</span>";
  const all = (el, q) => [...el.querySelectorAll(q)];

  /* The claim in words, why it is a guess, and every source; with the quotes when asked. */
  function proof(x, quotes) {
    const src = (x.r.sources || []).map((s) => {
      const label = esc([s.publisher || s.title || "source", s.date].filter(Boolean).join(", "));
      return "<div>" + (/^https?:\/\//.test(s.url || "") ? '<a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer">' + label + "</a>" : label) +
        (quotes && s.quote ? ' <q>' + esc(s.quote) + "</q>" : "") + "</div>";
    }).join("");
    return esc(x.r.what) + " " + guessTag(x) + '<div class="cv-src-list">' + (x.guess && x.r.note ? "<div>Why a guess: " + esc(x.r.note) + "</div>" : "") + src + "</div>";
  }

  /* 1. Left to right. Cards and lines are kept between draws, so a new company slides into place. */
  function leftToRight(host) {
    const t = C.selected, g = grp(t), KEEP = 7, H = 46, GAP = 9;
    if (!host.querySelector(".cv-flow")) {
      host.innerHTML = '<div class="cv-top"><span class="cv-t"></span><span class="cv-h">goods move left to right, money comes back the other way</span></div><div class="cv-flow"><svg aria-hidden="true"></svg></div><div class="cv-strips"></div><div class="cv-say"></div>' + KEY;
    }
    host.querySelector(".cv-t").textContent = C.name(t) + ": who it buys from and who it sells to";
    const flow = host.querySelector(".cv-flow"), svg = flow.querySelector("svg"), W = flow.clientWidth;
    if (!W) return;
    const tight = W < 760, cw = tight ? Math.floor((W - 24) / 3) : W < 960 ? 160 : 200, hw = tight ? cw : W < 960 ? 150 : 190, gap = (W - hw) / 2 - cw;
    const shown = (k) => (g[k].length > KEEP + 1 && !T.open[k] ? g[k].slice(0, KEEP) : g[k]);
    const lists = { sup: shown("sup"), cus: shown("cus") };
    const rows = Math.max(3, ...["sup", "cus"].map((k) => lists[k].length + (lists[k].length < g[k].length ? 1 : 0)));
    const mid = 46 + (rows * (H + GAP) - GAP) / 2, hubX = (W - hw) / 2;
    flow.style.height = 46 + rows * (H + GAP) + "px";
    flow.classList.remove("hot");
    all(flow, ".cv-lab,.cv-colh").forEach((e) => e.remove());
    const oldCards = new Map(all(flow, ".cv-nd").map((e) => [e.dataset.key, e])), oldLines = new Map(all(flow, "path").map((e) => [e.dataset.key, e]));
    const card = (key, cls, html, x, y, w, h, click) => {
      let e = oldCards.get(key);
      oldCards.delete(key);
      if (!e) { e = document.createElement(click ? "button" : "div"); if (click) e.type = "button"; e.dataset.key = key; flow.appendChild(e); }
      e.className = "cv-nd " + cls; e.innerHTML = html; e.onclick = click; e.onmouseenter = e.onfocus = e.onmouseleave = e.onblur = null;
      Object.assign(e.style, { left: x + "px", top: y + "px", width: w + "px", height: h + "px" });
      return e;
    };
    const line = (key, d, cls) => ["base", "run"].map((part) => {
      let p = oldLines.get(key + "|" + part);
      oldLines.delete(key + "|" + part);
      if (!p) { p = document.createElementNS("http://www.w3.org/2000/svg", "path"); p.dataset.key = key + "|" + part; svg.appendChild(p); }
      p.setAttribute("class", part + " " + cls); p.setAttribute("d", d); p.style.d = 'path("' + d + '")';
      return p;
    });
    const text = (cls, html, x, y, right, max) => {
      const e = document.createElement("span");
      e.className = cls; e.innerHTML = html; e.style.top = y + "px"; e.style[right ? "right" : "left"] = x + "px";
      if (max) e.style.maxWidth = max + "px";
      flow.appendChild(e);
    };
    const say = (x) => {
      host.querySelector(".cv-say").innerHTML = x ? "<b>" + nm(x.r.from) + (x.r.kind === "supplies" || x.r.kind === "invests" ? " \u2192 " : " and ") + nm(x.r.to) + ".</b> " + proof(x)
        : "Point at a company to read what ties it to " + nm(t) + " and where that comes from.";
    };
    for (const k of ["sup", "cus"]) {
      const list = lists[k], more = g[k].length - list.length, n = list.length + (more ? 1 : 0), top = mid - (n * (H + GAP) - GAP) / 2, x = k === "sup" ? 0 : W - cw;
      text("cv-colh", ROLE[k] + " " + g[k].length + "<small>" + (k === "sup" ? "suppliers" : "customers") + "</small>", 0, 0, k === "cus");
      if (!list.length) text("cv-none cv-empty", "nobody on the map", 0, mid - 10, k === "cus");
      list.forEach((r, i) => {
        const y = top + i * (H + GAP), cy = y + H / 2, hy = mid + (i - (n - 1) / 2) * Math.min(9, 60 / n), key = r.o + "|" + k + "|" + list.slice(0, i).filter((q) => q.o === r.o).length;
        const [x0, y0, x1, y1] = k === "sup" ? [cw, cy, hubX, hy] : [hubX + hw, hy, W - cw, cy], m = (x0 + x1) / 2;
        const lines = line(key, "M" + x0 + " " + y0 + "C" + m + " " + y0 + " " + m + " " + y1 + " " + x1 + " " + y1, k + (r.guess ? " guess" : ""));
        const e = card(key, k + (r.guess ? " guess" : ""), "<b>" + nm(r.o) + dot(r.o) + "</b><span>" + esc(tight ? r.tag : layerName(r.o)) + "</span>", x, y, cw, H, () => C.pick(r.o));
        e.dataset.t = r.o;
        if (!tight && r.tag) text("cv-lab", esc(r.tag), cw + 10, cy - 9, k === "cus", gap - 24);
        e.onmouseenter = e.onfocus = () => { flow.classList.add("hot"); all(svg, "path").forEach((p) => p.classList.toggle("on", lines.includes(p))); say(r); };
        e.onmouseleave = e.onblur = () => flow.classList.remove("hot");
      });
      if (more) card("more|" + k, "more", more + " more", x, top + list.length * (H + GAP), cw, H, () => { T.open[k] = true; leftToRight(host); });
    }
    card("hub", "hub", "<b>" + nm(t) + "</b><span>" + esc(layerName(t)) + "</span>", hubX, mid - 45, hw, 90, null);
    oldCards.forEach((e) => e.remove());
    oldLines.forEach((e) => e.remove());
    host.querySelector(".cv-strips").innerHTML = [["riv", "Fights for the same customers"], ["tie", "Tied by an investment or a partnership"]]
      .map(([k, h]) => '<div class="cv-strip ' + k + '"><h4>' + h + "</h4>" + chips(g[k], k, "nobody on the map") + "</div>").join("");
    all(host, ".cv-strips .cv-chip").forEach((b) => { b.onmouseenter = b.onfocus = () => say(g[b.dataset.k][b.dataset.i]); b.onclick = () => C.pick(b.dataset.t); });
    say(null);
  }

  /* 2. Four questions. */
  function fourQuestions(host) {
    const g = grp(C.selected), n = nm(C.selected);
    host.innerHTML = '<div class="cv-qs">' + [
      ["sup", "Who does " + n + " depend on?", "If one of these stops delivering, " + n + " has a problem."],
      ["cus", "Who pays " + n + "?", "If one of these spends less, " + n + " earns less."],
      ["riv", "Who wants its place?", "They sell something similar to the same buyers."],
      ["tie", "Who is tied to it by money or a deal?", "Investments and partnerships."],
    ].map(([k, h, p], i) => '<div class="cv-q ' + k + '" style="animation-delay:' + i * 70 + 'ms"><h4><i>' + g[k].length + "</i>" + h + "</h4><p>" + p + "</p>" + chips(g[k], k, "Nobody on the map.") + "</div>").join("") +
      '</div><div class="cv-say">Click a company to read the reason and its source.</div>' + KEY;
    const list = all(host, ".cv-chip");
    list.forEach((b) => { b.setAttribute("aria-pressed", "false"); b.onclick = () => {
      list.forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      const say = host.querySelector(".cv-say");
      say.innerHTML = '<button type="button" class="btn cv-go">Show ' + nm(b.dataset.t) + "</button><b>" + nm(b.dataset.t) + ".</b> " + proof(g[b.dataset.k][b.dataset.i], true);
      say.querySelector(".cv-go").onclick = () => C.pick(b.dataset.t);
    }; });
  }

  /* 3. Who feels it. */
  function whoFeelsIt(host) {
    const up = T.less, n = nm(C.selected), { one, two } = ripple(C.selected, C.relations, up);
    const order = (list) => list.sort((a, b) => mine(b.o) - mine(a.o) || a.guess - b.guess || C.name(a.o).localeCompare(C.name(b.o)));
    const yours = one.concat(two).filter((x) => mine(x.o)).length;
    const col = (list, delay, sub) => order(list).map((x, i) => '<button type="button" class="cv-hit' + (mine(x.o) ? " mine" : "") + (x.guess ? " guess" : "") + '" data-t="' + esc(x.o) + '" style="animation-delay:' + (delay + i * 45) + 'ms">' +
      dot(x.o) + "<b>" + nm(x.o) + "</b>" + guessTag(x) + "<small>" + sub(x) + "</small></button>").join("") || '<span class="cv-none">Nobody on the map.</span>';
    host.innerHTML = '<div class="cv-top"><span class="cv-t">What if ' + n + "\u2026</span>" +
      '<span class="ch-seg" role="group" aria-label="What happens"><button type="button" data-less="1" aria-pressed="' + up + '">buys less</button><button type="button" data-less="" aria-pressed="' + !up + '">cannot deliver</button></span>' +
      '<span class="cv-h cv-sp">' + (yours ? yours + " of yours within two steps" : "none of yours within two steps") + "</span></div>" +
      '<div class="cv-rip"><div><h4>Here it starts<small>&nbsp;</small></h4><div class="cv-src"><b>' + n + "</b><span>" + (up ? "buys less" : "cannot deliver") + "</span></div></div>" +
      "<div><h4>Feels it first<small>" + (up ? "sells directly to " : "buys directly from ") + n + "</small></h4>" + col(one, 200, (x) => esc(x.tag)) + "</div>" +
      "<div><h4>One step further<small>" + (up ? "sells to those companies" : "buys from those companies") + "</small></h4>" + col(two, 500, (x) => "via " + nm(x.vias[0]) + (x.vias.length > 1 ? " +" + (x.vias.length - 1) : "")) + "</div></div>" +
      '<p class="cv-note">This shows who is connected, not how much it would cost them: the map holds no amounts.</p>' + KEY;
    all(host, "[data-less]").forEach((b) => { b.onclick = () => { T.less = !!b.dataset.less; whoFeelsIt(host); host.querySelector('[data-less][aria-pressed="true"]').focus({ preventScroll: true }); }; });
    all(host, ".cv-hit").forEach((b) => { b.onclick = () => C.pick(b.dataset.t); });
  }

  /* 4. Stages. */
  function stages(host) {
    const lit = C.selected, g = lit ? grp(lit) : null, roles = {};
    if (g) for (const k of ["tie", "riv", "cus", "sup"]) for (const x of g[k]) roles[x.o] = { k, guess: x.guess };   // the trade wins, so it is written last
    const WORD = { sup: "supplier", cus: "customer", riv: "competitor", tie: "tied" };
    host.innerHTML = '<div class="cv-top"><span class="cv-t">From the first machine to the finished product</span><span class="cv-h">' +
      (lit ? "<b>" + nm(lit) + "</b> buys from " + g.sup.length + " and sells to " + g.cus.length + "; click it again to clear" : "") + "</span></div>" +
      '<div class="cv-ends"><span>first: tools and parts</span><span>last: the product people use</span></div><div class="cv-arrow"></div>' +
      '<div class="cv-stages' + (lit ? " dim" : "") + '">' + C.rows.map((l, i) => {
        const own = l.tickers.filter(mine), rest = l.tickers.filter((t) => !mine(t)), open = T.stages.has(l.id);
        const show = own.concat(rest.filter((t) => open || !own.length || t === lit || roles[t])), hidden = l.tickers.length - show.length;
        return '<div class="cv-stg"><span class="cv-n">' + (i + 1) + "</span><h4>" + esc(l.name) + "</h4><p>" + (PLAIN[l.id] || "") + "</p>" + show.map((t) => {
          const r = roles[t], me = t === lit;
          return '<button type="button" class="cv-cell' + (mine(t) ? " mine" : "") + (me ? " me" : r ? " lit " + r.k + (r.guess ? " guess" : "") : "") + '" data-t="' + esc(t) + '" aria-pressed="' + me + '">' + nm(t) +
            (!me && r ? "<small>" + WORD[r.k] + (r.guess ? ", guess" : "") + "</small>" : "") + "</button>";
        }).join("") + (hidden || (open && own.length) ? '<button type="button" class="cv-oth" data-l="' + esc(l.id) + '">' + (hidden ? "+ " + hidden + (hidden > 1 ? " others" : " other") : "show fewer") + "</button>" : "") + "</div>";
      }).join("") + '</div><div class="cv-key"><span><b class="cv-dot"></b> green = in your app</span><span><i class="d"></i>guess</span></div>';
    all(host, ".cv-cell").forEach((b) => { b.onclick = () => C.pick(b.dataset.t === lit ? "" : b.dataset.t); });
    all(host, ".cv-oth").forEach((b) => { b.onclick = () => { const l = b.dataset.l; if (!T.stages.delete(l)) T.stages.add(l); C.still = true; host.classList.add("still"); stages(host); }; });
  }

  /* 5. River. */
  function river(host) {
    const links = C.relations.filter((r) => r.kind === "supplies"), used = new Set(links.flatMap((r) => [r.from, r.to]));
    const cols = C.rows.map((l) => ({ name: l.name, tickers: l.tickers.filter((t) => used.has(t)) })).filter((l) => l.tickers.length);
    if (!cols.length) { host.innerHTML = '<p class="cv-none">No deliveries on the map.</p>'; return; }
    const CW = 98, W = Math.max(1140, cols.length * 124), step = cols.length > 1 ? (W - CW) / (cols.length - 1) : 0, H = Math.max(440, 60 + 44 * Math.max(...cols.map((c) => c.tickers.length))), pos = {};
    cols.forEach((c, i) => c.tickers.forEach((t, j) => { pos[t] = { x: i * step, y: 32 + (H - 60) * (j + .5) / c.tickers.length, i }; }));
    const path = (r) => {
      const a = pos[r.from], b = pos[r.to];
      if (b.i > a.i) { const x0 = a.x + CW, m = Math.max(20, (b.x - x0) / 2); return "M" + x0 + " " + (a.y + 14) + "C" + (x0 + m) + " " + (a.y + 14) + " " + (b.x - m) + " " + (b.y + 14) + " " + b.x + " " + (b.y + 14); }
      const top = Math.min(a.y, b.y) - 34;                       // back up the chain: an arc over the boxes
      return "M" + (a.x + CW / 2) + " " + a.y + "C" + (a.x + CW / 2) + " " + top + " " + (b.x + CW / 2) + " " + top + " " + (b.x + CW / 2) + " " + b.y;
    };
    const cut = (s) => (s.length > 14 ? s.slice(0, 13) + "\u2026" : s);
    host.innerHTML = '<div class="cv-top"><span class="cv-t">Every delivery at once</span><span class="cv-h cv-count"></span></div><div class="cv-river"><svg viewBox="0 0 ' + W + " " + (H + 10) + '" role="group" aria-label="Deliveries between companies">' +
      cols.map((c, i) => '<text class="cv-rh" x="' + (i * step + CW / 2) + '" y="14" text-anchor="middle">' + esc(c.name.split(" & ")[0]) + "</text>").join("") +
      links.map((r, i) => '<path data-i="' + i + '" class="' + (isGuess(r) ? "guess" : "") + '" d="' + path(r) + '"/>').join("") +
      Object.keys(pos).map((t) => '<g data-t="' + esc(t) + '" tabindex="0" role="button" aria-label="' + nm(t) + '" class="' + (mine(t) ? "mine" : "") + '"><rect x="' + pos[t].x + '" y="' + pos[t].y + '" width="' + CW + '" height="28" rx="5"/><text x="' + (pos[t].x + CW / 2) + '" y="' + (pos[t].y + 18) + '" text-anchor="middle">' + esc(cut(C.name(t))) + "</text></g>").join("") +
      '</svg></div><div class="cv-key"><span class="sup"><i></i>what it depends on</span><span class="cus"><i></i>where its goods end up</span><span><i class="d"></i>guess</span><span><b class="cv-dot"></b> in your app</span></div>';
    const svg = host.querySelector("svg"), kept = pos[C.selected] ? C.selected : "", firms = (n) => n + (n === 1 ? " company" : " companies");
    const show = (t) => {
      const u = t ? reach(t, links, true) : null, d = t ? reach(t, links, false) : null;
      svg.classList.toggle("hot", !!t);
      all(svg, "path").forEach((p) => { const i = +p.dataset.i; p.classList.toggle("dn", !!t && d.used.has(i)); p.classList.toggle("up", !!t && !d.used.has(i) && u.used.has(i)); });
      all(svg, "g").forEach((e) => { const x = e.dataset.t; e.classList.toggle("me", x === t); e.classList.toggle("on", !!t && (x === t || u.seen.has(x) || d.seen.has(x))); });
      host.querySelector(".cv-count").textContent = t ? C.name(t) + " depends on " + firms(u.seen.size) + ", and its goods reach " + d.seen.size : "";
    };
    all(svg, "g").forEach((e) => {
      const go = () => C.pick(e.dataset.t === kept ? "" : e.dataset.t);
      e.onmouseenter = e.onfocus = () => show(e.dataset.t);
      e.onmouseleave = e.onblur = () => show(kept);
      e.onclick = go;
      e.onkeydown = (k) => { if (k.key === "Enter" || k.key === " ") { k.preventDefault(); go(); } };
    });
    show(kept);
  }

  /* 6. The way between two companies. */
  function connection(host) {
    const list = connected(), tries = examples(list.filter(mine), C.relations);
    if (!list.includes(T.from) || !list.includes(T.to)) [T.from, T.to] = tries[0] || [list[0], list[1]];
    const found = routes(T.from, T.to, C.relations), options = (v) => list.map((t) => '<option value="' + esc(t) + '"' + (t === v ? " selected" : "") + ">" + nm(t) + "</option>").join("");
    const hop = (a, s) => {
      const r = s.r, ahead = r.from === a.t, trade = r.kind === "supplies";
      return '<span class="cv-hop ' + (trade ? "cus" : "tie") + (isGuess(r) ? " guess" : "") + '">' + esc(trade ? r.short || "supplies" : r.kind === "partner" ? "partners" : "invests in") + (isGuess(r) ? " (guess)" : "") +
        (r.kind === "partner" ? "" : '<i class="' + (ahead ? "r" : "l") + '">' + (ahead ? "\u25B6" : "\u25C0") + "</i>") + "</span>";
    };
    host.innerHTML = '<div class="cv-top"><span class="cv-t">How is</span><select data-w="from" aria-label="First company">' + options(T.from) + '</select><span class="cv-t">connected to</span><select data-w="to" aria-label="Second company">' + options(T.to) + "</select>" +
      '<span class="cv-sp cv-chips">' + tries.map(([a, b]) => '<button type="button" class="cv-chip" data-a="' + esc(a) + '" data-b="' + esc(b) + '">' + nm(a) + " \u2192 " + nm(b) + "</button>").join("") + "</span></div>" +
      (T.from === T.to ? '<p class="cv-none">Choose two different companies.</p>' : found.slice(0, 4).map((p, i) => '<div class="cv-route" style="animation-delay:' + i * 90 + 'ms">' +
        p.map((s, j) => (j ? hop(p[j - 1], s) : "") + '<span class="cv-st' + (mine(s.t) ? " mine" : "") + '">' + nm(s.t) + "</span>").join("") + "</div>").join("") || '<p class="cv-none">No connection on the map.</p>') +
      '<div class="cv-key"><span>the arrow points from the seller to the buyer, or from the investor to the company</span>' + (found.length > 4 ? "<span>" + (found.length - 4) + " more of the same length</span>" : "") + '<span><i class="d"></i>guess</span></div>';
    all(host, "select").forEach((s) => { s.onchange = () => { T[s.dataset.w] = s.value; connection(host); host.querySelector('[data-w="' + s.dataset.w + '"]').focus({ preventScroll: true }); }; });
    all(host, "[data-a]").forEach((b) => { b.onclick = () => { T.from = b.dataset.a; T.to = b.dataset.b; connection(host); }; });
  }

  /* 7. A section per company. */
  function byCompany(host) {
    const every = connected(), list = every.filter((t) => T.only === "all" || mine(t)), old = host.querySelector(".cv-scr"), at = old && C.still ? old.scrollTop : 0;
    host.innerHTML = '<div class="cv-top"><span class="cv-t">Relations by company</span><span class="ch-seg" role="group" aria-label="Which companies">' +
      [["all", "All " + every.length], ["mine", "In your app " + every.filter(mine).length]].map(([k, l]) => '<button type="button" data-only="' + k + '" aria-pressed="' + (T.only === k) + '">' + l + "</button>").join("") + "</span></div>" +
      '<div class="cv-shelf"><nav class="cv-idx" aria-label="Companies">' + list.map((t) => '<button type="button" data-t="' + esc(t) + '">' + nm(t) + dot(t) + "</button>").join("") + '</nav><div class="cv-scr">' +
      list.map((t) => {
        const g = grp(t);
        return '<section class="cv-co" data-t="' + esc(t) + '"><h4>' + nm(t) + (C.name(t) !== t && t.length < 6 ? "<small>" + esc(t) + "</small>" : "") + dot(t) + mix(g, 7) + "</h4>" +
          Object.keys(g).filter((k) => g[k].length).map((k) => '<div class="cv-rw ' + k + '"><span>' + ROLE[k] + "</span>" + chips(g[k], k, "") + "</div>").join("") + "</section>";
      }).join("") + "</div></div>" + KEY;
    const scr = host.querySelector(".cv-scr"), go = (t, behavior) => { const s = all(scr, ".cv-co").find((x) => x.dataset.t === t); if (s) scr.scrollTo({ top: s.offsetTop, behavior: behavior || "smooth" }); };
    scr.scrollTop = at;
    all(host, "[data-only]").forEach((b) => { b.onclick = () => { T.only = b.dataset.only; byCompany(host); host.querySelector('[data-only][aria-pressed="true"]').focus({ preventScroll: true }); }; });
    all(host, ".cv-idx button").forEach((b) => { b.onclick = () => go(b.dataset.t); });
    all(scr, ".cv-chip").forEach((b) => { b.setAttribute("aria-expanded", "false"); b.onclick = () => {
      const row = b.closest(".cv-rw"), was = b.getAttribute("aria-expanded") === "true";
      all(row, ".cv-det").forEach((e) => e.remove());
      all(row, ".cv-chip").forEach((x) => x.setAttribute("aria-expanded", "false"));
      if (was) return;
      b.setAttribute("aria-expanded", "true");
      const d = document.createElement("div");
      d.className = "cv-det"; d.innerHTML = proof(grp(b.closest(".cv-co").dataset.t)[b.dataset.k][b.dataset.i], true);
      row.appendChild(d);
    }; });
    if (C.jump) {
      if (T.only === "mine" && !mine(C.jump)) { T.only = "all"; byCompany(host); return; }
      go(C.jump, "instant"); C.jump = "";
    }
  }

  /* 8. A list and one company's relations. */
  function listAndDetail(host) {
    const list = connected(), t = C.selected, g = grp(t), old = host.querySelector(".cv-li"), at = old ? old.scrollTop : -1;
    let i = 0;
    host.innerHTML = '<div class="cv-md"><div class="cv-li">' + list.map((x) => {
      const h = grp(x);
      return '<button type="button" data-t="' + esc(x) + '" aria-current="' + (x === t) + '"><span>' + nm(x) + " " + dot(x) + "</span><em>" + Object.values(h).flat().length + "</em>" + mix(h, 8) + "</button>";
    }).join("") + '</div><div class="cv-rows"><div class="cv-top"><span class="cv-t">' + nm(t) + '</span><span class="cv-h">' + esc(layerName(t)) + "</span></div>" +
      (Object.keys(g).flatMap((k) => g[k].map((x) => '<details class="' + k + '" style="animation-delay:' + Math.min(i++, 14) * 25 + 'ms"><summary><i>' + ROLE[k] + "</i><b>" + dot(x.o) + " " + nm(x.o) + "</b><span>" + esc(x.tag || x.r.what) + "</span>" + (guessTag(x) || "<span></span>") +
        '</summary><div class="cv-det">' + proof(x, true) + "</div></details>")).join("") || '<p class="cv-none">No relations on the map.</p>') + "</div></div>" + KEY;
    const li = host.querySelector(".cv-li"), now = li.querySelector('[aria-current="true"]');
    if (at >= 0) li.scrollTop = at;
    if (now && (now.offsetTop < li.scrollTop || now.offsetTop + now.offsetHeight > li.scrollTop + li.clientHeight)) li.scrollTop = now.offsetTop - li.clientHeight / 2;
    all(li, "button").forEach((b) => { b.onclick = () => { C.pick(b.dataset.t); const n = host.querySelector('.cv-li [aria-current="true"]'); if (n) n.focus({ preventScroll: true }); }; });
  }

  const DRAW = { 1: leftToRight, 2: fourQuestions, 3: whoFeelsIt, 4: stages, 5: river, 6: connection, 7: byCompany, 8: listAndDetail };

  window.ChainDesigns = {
    VERSIONS,
    draw(host, n, ctx) {
      if (!C || C.selected !== ctx.selected) T.open = {};
      C = ctx;
      host.classList.toggle("still", !!ctx.still);
      DRAW[n](host);
    },
  };
})();
