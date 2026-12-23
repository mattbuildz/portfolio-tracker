"use strict";

/* Holdings tab, two pictures of what is held: a map (tile area = money, colour =
   profit or drift) and one card per company with its price against your average.
   The daily prices come from /api/history through overview.js. app.js calls
   renderHoldings(state) after every render, overview.js when the history lands. */

let mapSize = "value", mapColour = "profit";      // or "profit" and "drift"; remembered in the browser
let mapPick = null;              // the tile the side panel describes; null = the largest
let holdingsState = null;
const MAP_PROFIT = 35, MAP_DRIFT = 9;      // where the two colour scales reach full strength, % and pp

/* What the tiles are sized by. By profit, the best earner is the largest and the
   largest loss the smallest. Area can only be positive, so it counts how far a
   company is above the worst one, plus a floor that leaves the worst room for its figures. */
function mapSizes(rows, by) {
  if (by !== "profit") return rows.map(r => r.v);
  const pl = rows.map(r => r.pl || 0), low = Math.min(...pl), span = Math.max(...pl) - low;
  return span > 0 ? pl.map(v => v - low + span * .2) : rows.map(r => r.v);
}
const mapRows = (state) => state.rows.filter(r => r.priced && r.v > 0 && (state.wealthMode || !r.parked)).sort((a, b) => b.v - a.v);
const plPct = (r) => (r.basis ? r.pl / r.basis * 100 : null);

function renderHoldings(state) {
  if (state) holdingsState = state;
  if (!holdingsState || $("panel-holdings").hidden) return;      // drawn when the tab opens
  drawMap();
  drawCards();
}

function drawMap() {
  const state = holdingsState, box = $("map"), rows = mapRows(state);
  for (const b of document.querySelectorAll("#map-size button")) b.setAttribute("aria-pressed", String(b.dataset.v === mapSize));
  for (const b of document.querySelectorAll("#map-colour button")) b.setAttribute("aria-pressed", String(b.dataset.v === mapColour));

  const out = state.rows.filter(r => !r.priced && r.s > 0).map(r => r.t), bonds = state.wealthMode ? [] : state.rows.filter(r => r.parked).map(r => r.t);
  $("map-note").textContent = [
    mapSize === "profit" ? "The more a company has earned, the larger its tile; the largest loss is the smallest." : "Tile area is the current value.",
    out.length ? out.join(", ") + (out.length === 1 ? " has" : " have") + " no price, so no tile." : "",
    bonds.length ? "Bonds are left out while the switch at the top says Equities." : "",
  ].filter(Boolean).join(" ");
  $("map-empty").hidden = rows.length > 0;
  $("map-body").hidden = !rows.length;
  if (!rows.length) { box.textContent = ""; return; }

  const c = { mid: themeHex("--viz-mid"), up: themeHex("--teal"), down: themeHex("--red"), over: themeHex("--amber"), under: themeHex("--blue") };
  const drift = mapColour === "drift";
  $("map-scale").style.background = "linear-gradient(90deg," + [-1, -.75, -.5, -.25, 0, .25, .5, .75, 1].map(v =>
    drift ? diverging(c.mid, c.under, c.over, v) : diverging(c.mid, c.down, c.up, v)).join(",") + ")";
  $("map-low").textContent = drift ? MAP_DRIFT + " pp under target" : MINUS + MAP_PROFIT + "%";
  $("map-high").textContent = drift ? MAP_DRIFT + " pp over" : "+" + MAP_PROFIT + "%";

  const W = box.clientWidth, H = box.clientHeight;
  if (!W || !H) return;
  const sizes = mapSizes(rows, mapSize), order = rows.map((_, i) => i).sort((a, b) => sizes[b] - sizes[a]);
  const boxes = [];
  squarify(order.map(i => sizes[i]), W, H).forEach((b, k) => { boxes[order[k]] = b; });

  const old = new Map([...box.children].map(el => [el.dataset.t, el]));
  rows.forEach((r, i) => {
    let el = old.get(r.t);
    old.delete(r.t);
    if (!el) {
      el = document.createElement("button");
      el.type = "button";
      el.className = "tile";
      el.dataset.t = r.t;
      el.style.setProperty("--i", i);
      el.innerHTML = '<span class="tile-spark"></span><b></b><span class="tile-a"></span><span class="tile-b"></span>';
      el.querySelector("b").textContent = r.t;
      box.appendChild(el);
    }
    const b = boxes[i], p = plPct(r), v = drift ? (r.d === null ? 0 : r.d / MAP_DRIFT) : (p || 0) / MAP_PROFIT;
    const fill = drift ? diverging(c.mid, c.under, c.over, v) : diverging(c.mid, c.down, c.up, v);
    Object.assign(el.style, { left: b.x + 1.5 + "px", top: b.y + 1.5 + "px", width: Math.max(0, b.w - 3) + "px", height: Math.max(0, b.h - 3) + "px",
      background: fill, color: inkOn(fill) });
    el.dataset.size = b.w > 150 && b.h > 110 ? "l" : b.w > 72 && b.h > 50 ? "m" : b.w > 55 && b.h > 44 ? "n" : b.w > 44 && b.h > 24 ? "s" : "xs";
    el.querySelector(".tile-a").textContent = drift ? (r.d === null ? "no target" : points(r.d)) : pct(p, 1);
    // The amount in full on a large tile, in whole dollars on a small one, and left out only where it does not fit.
    const amount = el.querySelector(".tile-b"), large = el.dataset.size === "l", whole = Math.round(Math.abs(r.pl)).toLocaleString("en-US");
    amount.textContent = mapSize === "profit" ? (large ? money(r.pl, true) : (r.pl < 0 ? MINUS : "+") + "$" + whole)
      : moneyShort(r.v) + (large && r.w !== null ? " · " + r.w.toFixed(1) + "%" : "");
    el.dataset.amount = String(large || (b.h > 72 && amount.offsetLeft + amount.offsetWidth + 6 <= b.w));
    el.setAttribute("aria-label", r.name + ", " + money(r.v) + ", " + pct(p, 1) + ". Open the company page");
    const h = historyOf(r.t), slot = el.querySelector(".tile-spark"), key = h ? ovVersion + r.t : "";
    if (slot.dataset.key !== key) { slot.dataset.key = key; slot.innerHTML = h ? priceSvg(h, "spark").html : ""; }
  });
  old.forEach(el => el.remove());
  drawMapSide(rows);
}

function drawMapSide(rows) {
  const r = rows.find(x => x.t === mapPick) || rows[0], box = $("map-side"), h = historyOf(r.t), p = plPct(r);
  for (const el of $("map").children) el.classList.toggle("on", el.dataset.t === mapPick);
  const line = (k, v, cls) => '<div><dt>' + k + '</dt><dd class="num ' + (cls || "") + '">' + v + "</dd></div>";
  box.innerHTML = '<div class="ms-t">' + esc(r.t) + '</div><div class="ms-n">' + esc(shortName(r.name)) + "</div>" +
    '<div class="ms-spark">' + (h ? priceSvg(h).html : "") + '</div><div class="ms-cap">' + (h ? "against your average since " + ovData.dates[firstHeld(h)] : "no price history") + "</div>" +
    "<dl>" + line("Current value", money(r.v)) + line("Paid", money(r.paid)) +
    line("Profit", money(r.pl, true) + "<small>" + pct(p, 1) + "</small>", r.pl >= 0 ? "gain" : "loss") +
    line("Shares", shares(r.s)) + line("Average price", money(r.c)) + line("Price now", money(r.price)) +
    line("Weight / target", (r.w === null ? "—" : r.w.toFixed(1) + "%") + " / " + (r.parked ? "none" : r.target.toFixed(1) + "%")) + "</dl>";
}

/* ---------- cards ---------- */
let cardPlots = [];              // [{el, h, from, y, r}] of the cards on screen
let cardsKey = "";

function drawCards() {
  const box = $("cards"), rows = mapRows(holdingsState).filter(r => !r.parked), have = rows.filter(r => historyOf(r.t));
  const wait = typeof ovBusy !== "undefined" && ovBusy && !ovData;
  $("cards-empty").hidden = have.length > 0;
  $("cards-empty").textContent = !rows.length ? "Nothing priced yet. Record a buy and fetch prices."
    : wait ? "Loading price history…" : "Price history is not available right now.";
  $("cards-key").hidden = !have.length;
  const without = rows.filter(r => !historyOf(r.t)).map(r => r.t);
  $("cards-note").textContent = have.length && without.length ? "No price history from the source for " + without.join(", ") + "." : "";

  const key = have.length ? ovVersion + "|" + have.map(r => r.t).join() : "";
  if (key !== cardsKey || box.children.length !== have.length) {
    cardsKey = key;
    box.textContent = "";
    cardPlots = have.map((r, i) => {
      const h = historyOf(r.t), from = firstHeld(h), pic = priceSvg(h, "viz-reveal"), n = h.close.length;
      const el = document.createElement("article");
      el.className = "pcard";
      el.style.setProperty("--i", i);
      el.innerHTML = '<button type="button" class="pcard-head"><span class="pc-t"></span><span class="pc-p num"></span><span class="pc-n"></span><span class="pc-v num"></span></button>' +
        '<div class="pcard-plot">' + pic.html + h.marks.filter(m => m.i >= from).map(m => tradeMark(m.kind,
          "left:" + dayAt(m.i, from, n) + "%;top:" + Math.max(0, Math.min(100, pic.y(m.price))) + "%")).join("") +
        '<i class="pc-cursor"></i><i class="pc-dot"></i></div><div class="pc-since">since ' + ovData.dates[from] + "</div>";
      el.dataset.many = String(h.marks.length > 14);
      el.querySelector(".pc-t").textContent = r.t;
      el.querySelector("button").addEventListener("click", () => openCompany(r.t, "holdings"));
      box.appendChild(el);
      return { el, h, from, y: pic.y, r };
    });
  }
  cardPlots.forEach(c => { c.r = rows.find(r => r.t === c.r.t); });
  readCards(null);
}

/* Each card runs from the day you first held the company, or a recent purchase
   would be a sliver. Pointing at a day on one card reads that same day on all. `i` is the day, null means now. */
function readCards(i) {
  const day = i === null ? null : ovData.dates[i];
  $("cards-hint").textContent = day ? day + ", the same day on every card" : "point at a chart to read one day on all of them";
  for (const { el, h, from, y, r } of cardPlots) {
    const on = i !== null && i >= from && h.close[i] !== null, avg = on ? h.avg[i] : null;
    const p = i === null ? plPct(r) : on && avg ? (h.close[i] / avg - 1) * 100 : null, tag = el.querySelector(".pc-p");
    tag.textContent = i !== null && p === null ? "not held" : pct(p, 1);
    tag.classList.toggle("gain", p !== null && p >= 0);
    tag.classList.toggle("loss", p !== null && p < 0);
    el.querySelector(".pc-n").textContent = on ? "price " + money(h.close[i]) : shortName(r.name);
    el.querySelector(".pc-v").textContent = on ? (avg ? "average " + money(avg) : "") : i === null ? moneyShort(r.v) + (r.w === null ? "" : " · " + r.w.toFixed(1) + "%") : "";
    el.dataset.on = String(on);
    if (!on) continue;
    const left = dayAt(i, from, h.close.length) + "%";
    el.querySelector(".pc-cursor").style.left = left;
    Object.assign(el.querySelector(".pc-dot").style, { left, top: y(h.close[i]) + "%" });
  }
}

if (typeof document !== "undefined") {
  if (localStorage.getItem("mapSize") === "profit") mapSize = "profit";
  if (localStorage.getItem("mapColour") === "drift") mapColour = "drift";
  const pick = (id, key, set) => $(id).addEventListener("click", (e) => {
    const v = e.target.dataset.v;
    if (!v) return;
    set(v);
    localStorage.setItem(key, v);
    drawMap();
  });
  pick("map-size", "mapSize", (v) => { mapSize = v; });
  pick("map-colour", "mapColour", (v) => { mapColour = v; });

  const tileAt = (e) => (e.target.closest ? e.target.closest(".tile") : null);
  const point = (t) => { if (t !== mapPick) { mapPick = t; drawMapSide(mapRows(holdingsState)); } };
  $("map").addEventListener("pointerover", (e) => { const t = tileAt(e); if (t) point(t.dataset.t); });
  $("map").addEventListener("focusin", (e) => { const t = tileAt(e); if (t) point(t.dataset.t); });
  $("map").addEventListener("pointerleave", () => point(null));
  $("map").addEventListener("click", (e) => { const t = tileAt(e); if (t) openCompany(t.dataset.t, "holdings"); });

  $("cards").addEventListener("pointermove", (e) => {
    const plot = e.target.closest(".pcard-plot");
    if (!plot || !ovData) return readCards(null);
    const b = plot.getBoundingClientRect(), card = cardPlots.find(c => c.el.contains(plot));
    if (card) readCards(dayFrom((e.clientX - b.left) / b.width * 100, card.from, card.h.close.length));
  });
  $("cards").addEventListener("pointerleave", () => { if (cardPlots.length) readCards(null); });

  // A new width needs a new layout, a new theme new colours. Opening the tab counts as a new width.
  new ResizeObserver(() => renderHoldings()).observe($("map"));
  new MutationObserver(() => renderHoldings()).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
}

if (typeof module !== "undefined") module.exports = { mapSizes };
