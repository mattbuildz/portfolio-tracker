"use strict";

/* The screen is prototype 0004, wired to real data: the weight bars, the
   stacked-pair table and the rebalancing engine are its code,
   with the dummy array replaced by whatever the server last read off disk
   and last fetched from the price source.

   Two things the prototype never had to handle, and this does:
   a position with no price at all, and an edit that has to reach the file. */

const $ = (id) => document.getElementById(id);
const MINUS = "−";
const today = () => new Date().toLocaleDateString("en-CA");   // YYYY-MM-DD, local
const SLICE = ["#2450C8","#0E7C86","#8A5A00","#5B3FB0","#B0341F","#3D7A2E",
               "#6B7280","#A8326B","#1F6FB2","#7A5C14","#4B5FA8","#9A5B3C"];
const reducedMotion =
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

let SERVER = null;        // last /api/state payload
let POSITIONS = [];       // that payload in the prototype's shape
let saveTimer = null;
let editingInput = null;
let autoBalance = true;
let previewExpanded = false;
/* Allocation view only — does not change value, profit, holdings or rebalance.
   Equities: weights among companies. With bonds: % of total wealth, bonds on the weight bars. */
let allocWithBonds = localStorage.getItem("allocWithBonds") === "1";
/* Order of the target-weight list only: name | now | target. */
let returnPeriod = localStorage.getItem("returnPeriod") || "max";
let cagrMethod = ["simple", "twr"].find(m => m === localStorage.getItem("cagrMethod")) || "xirr";
let targetSort = localStorage.getItem("targetSort") || "name";

/* ---------- formatting (prototype) ---------- */
function money(n, signed) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  const abs = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sign = n < 0 ? MINUS : (signed ? "+" : "");
  return sign + "$" + abs;
}
function moneyShort(n) { return "$" + Math.round(n || 0).toLocaleString("en-US"); }
function pct(n, dp) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  if (Math.abs(n) < 0.005) n = 0;
  return (n < 0 ? MINUS : "+") + Math.abs(n).toFixed(dp === undefined ? 2 : dp) + "%";
}
function shares(n) {
  return Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 4 });
}

/* A close is a date, not a moment: "just now" against yesterday's closing
   price is the exact lie the timestamp exists to prevent. */
function stampText(row) {
  if (!row.as_of) return "";
  if (row.as_of_kind === "close") {
    const d = new Date(row.as_of + "T00:00:00");
    return "close " + d.toLocaleDateString([], { day: "2-digit", month: "short" });
  }
  if (row.as_of_kind === "accrual") {
    const d = new Date(row.as_of + "T00:00:00");
    return "rate " + d.toLocaleDateString([], { day: "2-digit", month: "short" });
  }
  return whenText(row.as_of);
}
function whenText(iso) {
  if (!iso) return "never";
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  const clock = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (mins < 1) return "just now, " + clock;
  if (mins < 60) return mins + " min ago, " + clock;
  return d.toLocaleString([], { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

/* ---------- server ---------- */
async function api(path, body) {
  const res = await fetch(path, body === undefined
    ? {}
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const payload = await res.json();
  if (!res.ok || payload.http_status) throw new Error(payload.error || res.statusText);   // http_status: an error after a slow answer had begun (server.py)
  return payload;
}

function adopt(payload, opts) {
  // A target changed a moment ago and not sent yet outlives an answer to something else, such as a price fetch.
  const unsaved = saveTimer && SERVER && SERVER.active === payload.active;
  SERVER = payload;
  const held = Object.fromEntries(POSITIONS.map(p => [p.t, p]));
  POSITIONS = payload.holdings.map((h, i) => ({
    t: h.ticker,
    name: h.name || h.ticker,
    s: h.shares,
    c: h.avg_price,
    target: unsaved && held[h.ticker] ? held[h.ticker].target : h.target,
    parked: Boolean(h.parked),
    basisFx: h.basis_fx,
    price: h.price,
    as_of: h.as_of,
    as_of_kind: h.as_of_kind,
    source: h.source,
    col: SLICE[i % SLICE.length],
    lock: held[h.ticker] ? held[h.ticker].lock : false,
  }));
  render(opts);
}

/* Prices are the server's to know; the typed columns are the page's while a
   caret is in them. Used after a save so a keystroke never loses its field. */
function adoptPricesOnly(payload) {
  SERVER = payload;
  const byT = Object.fromEntries(payload.holdings.map(h => [h.ticker, h]));
  for (const p of POSITIONS) {
    const h = byT[p.t];
    if (!h) continue;
    p.price = h.price; p.as_of = h.as_of; p.as_of_kind = h.as_of_kind; p.source = h.source;
    p.basisFx = h.basis_fx;
  }
  render({ keepInputs: true });
}

/* ---------- sortable tables ----------
   One click sorts a column the way you would want it first — biggest number or
   A first — a second click reverses it, and a third puts the table back to the
   order it arranged itself in. That third click matters: the Overview table's
   own order is by drift, which is the thing it exists to show, and a sort you
   cannot undo would cost you it. */
const SORT = {};                       // table key → {key, dir}, or nothing

function sortRows(tableKey, rows, columns) {
  const spec = SORT[tableKey];
  const col = spec && columns[spec.key];
  if (!col) return rows;
  const dir = spec.dir === "asc" ? 1 : -1;
  return rows.slice().sort((a, b) => {
    const x = col.get(a), y = col.get(b);
    /* A missing number is not a small one. An unpriced row has no value and no
       profit to compare, so it sits at the bottom whichever way the column
       points, rather than pretending to be worth zero. */
    const xm = x === null || x === undefined || (typeof x === "number" && !Number.isFinite(x));
    const ym = y === null || y === undefined || (typeof y === "number" && !Number.isFinite(y));
    if (xm || ym) return xm && ym ? 0 : (xm ? 1 : -1);
    if (col.text) return String(x).localeCompare(String(y)) * dir;
    return (x - y) * dir;
  });
}

function wireSorting(tableKey, columns, onChange) {
  for (const th of document.querySelectorAll('th[data-sort="' + tableKey + '"]')) {
    const key = th.dataset.key;
    const label = th.textContent.trim();
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sort-btn";
    btn.innerHTML = "<span></span><i class=\"sort-arrow\"></i>";
    btn.firstChild.textContent = label;
    btn.addEventListener("click", () => {
      const col = columns[key] || {};
      const first = col.first || (col.text ? "asc" : "desc");
      const cur = SORT[tableKey];
      if (!cur || cur.key !== key) SORT[tableKey] = { key, dir: first };
      else if (cur.dir === first) SORT[tableKey] = { key, dir: first === "asc" ? "desc" : "asc" };
      else delete SORT[tableKey];
      onChange();
    });
    th.textContent = "";
    th.appendChild(btn);
  }
}

function paintSortHeaders(tableKey) {
  const spec = SORT[tableKey];
  for (const th of document.querySelectorAll('th[data-sort="' + tableKey + '"]')) {
    const on = spec && spec.key === th.dataset.key;
    th.setAttribute("aria-sort", on ? (spec.dir === "asc" ? "ascending" : "descending") : "none");
    const arrow = th.querySelector(".sort-arrow");
    if (arrow) arrow.textContent = on ? (spec.dir === "asc" ? "▲" : "▼") : "";
  }
}

/* What each sorted column reads, per table. */
const POSITION_COLUMNS = {
  name:   { get: r => r.name, text: true },
  shares: { get: r => r.s },
  avg:    { get: r => r.c },
  price:  { get: r => r.price },
  value:  { get: r => (r.priced ? r.v : null) },
  pl:     { get: r => r.pl },
  weight: { get: r => (r.w !== null && r.w !== undefined ? r.w : null) },
  drift:  { get: r => (r.priced && !r.parked ? r.d : null) },
};
/* ---------- derived state (prototype) ---------- */
function computed() {
  const rows = POSITIONS.map(p => {
    const priced = p.price !== null && p.price !== undefined;
    const v = priced ? p.s * p.price : 0;
    const paid = p.s * p.c;
    /* What the profit is measured against: for a PLN bond, the cost restated at
       today's exchange rate, so only its interest counts (server: bond_cost_today). */
    const basis = p.basisFx ? p.basisFx : paid;
    return { ...p, priced, v, paid, basis, pl: priced ? v - basis : null };
  });
  const equityTotal = rows.reduce((a, r) => a + (!r.parked && r.priced ? r.v : 0), 0);
  const total = rows.reduce((a, r) => a + r.v, 0);
  const hasParked = rows.some(r => r.parked);
  const wealthMode = allocWithBonds && hasParked;
  const denom = wealthMode ? total : equityTotal;

  rows.forEach(r => {
    /* Equity-only drift always — that is the rebalance signal. Display weight
       follows the allocation toggle: among equities, or of total wealth. */
    if (!r.parked && r.priced && equityTotal) {
      r.wEq = r.v / equityTotal * 100;
      r.d = r.wEq - r.target;
    } else {
      r.wEq = null;
      r.d = null;
    }
    if (!r.priced || !denom) { r.w = null; return; }
    if (r.parked && !wealthMode) { r.w = null; return; }
    r.w = r.v / denom * 100;
  });
  rows.sort((a, b) => {
    if (!wealthMode && a.parked !== b.parked) return a.parked ? 1 : -1;
    return Math.abs(b.d || 0) - Math.abs(a.d || 0);
  });
  return { rows, total, equityTotal, wealthMode, hasParked };
}
const atTarget = (r) => !r.parked && r.d !== null && Math.abs(r.d) < 0.005;
const stateTotal = (rows) => rows.reduce((a, r) => a + r.v, 0);

/* Which slice of the portfolio the page is showing. With nothing parked there
   is only one, and "all" is it. */
const scopeKey = () => (allocWithBonds || !SERVER.holdings.some(h => h.parked) ? "all" : "equities");
const realisedNow = () => (scopeKey() === "all" ? SERVER.realised : (SERVER.realised_by_scope || {}).equities) || 0;
const realisedCounted = () => ((SERVER.realised_by_scope || {})[scopeKey()]) || 0;

/* ---------- above the tabs ----------
   The portfolio's name, its buttons, and the Equities / With bonds switch in the
   top bar, which decides for the whole page whether parked bonds are counted. */
function renderHeader(state) {
  $("alloc-mode").hidden = !state.hasParked;
  for (const [id, on] of [["alloc-equities", !state.wealthMode], ["alloc-wealth", state.wealthMode]]) {
    $(id).classList.toggle("active", on);
    $(id).setAttribute("aria-pressed", String(on));
  }
  $("btn-sell").disabled = !state.rows.length;

  $("pf-title").textContent = SERVER.active_name;
  $("pf-name").textContent = SERVER.active_name;
  $("pf-avatar").textContent = (SERVER.active_name.trim()[0] || "P").toUpperCase();
  const nParked = state.rows.filter(r => r.parked).length;
  $("pf-sub").textContent = (nParked ? "US equities + parked bonds" : "US equities") +
    " · USD · " + state.rows.length +
    (state.rows.length === 1 ? " position" : " positions") + " · prices fetched on open";
  $("tab-holdings-count").textContent = POSITIONS.filter(p => allocWithBonds || !p.parked).length;
}

/* ---------- a company in this portfolio ----------
   Its name, and whether it is listed at all. Shares and average price are folded
   out of the ledger, so they change by buying, selling and splitting; the target
   weight is set on the Rebalance tab. A ticker with transactions behind it is
   fixed: retyping it would leave those filed under the old symbol. */
let editingCompany = null;       // the position in the dialog, or null for a new one

function companyDialog(p) {
  editingCompany = p || null;
  $("dlg-company-title").textContent = p ? "Edit " + p.t : "Add a company";
  $("company-hint").textContent = p
    ? "The name is only for you. Shares and average price follow the transactions."
    : "For a company you have not bought yet: its target weight is what puts it on the Rebalance plan. To record a purchase, use Buy…";
  $("company-ticker").value = p ? p.t : "";
  $("company-ticker").disabled = Boolean(p);
  $("company-name").value = p && p.name !== p.t ? p.name : "";
  $("company-target").value = "";
  $("company-target-field").hidden = Boolean(p);
  $("company-error").textContent = "";
  $("company-remove").hidden = !p;
  $("company-ok").textContent = p ? "Save" : "Add";
  $("dlg-company").showModal();
  (p ? $("company-name") : $("company-ticker")).focus();
}

async function saveCompany(e) {
  e.preventDefault();
  const t = $("company-ticker").value.trim().toUpperCase(), name = $("company-name").value.trim(), p = editingCompany;
  const problem = (text) => { $("company-error").textContent = text; };
  if (!p && !/^[A-Z0-9.\-]{1,10}$/.test(t)) return problem("Type a ticker, such as AAPL.");
  if (!p && POSITIONS.some(x => x.t === t)) return problem(t + " is already in this portfolio.");
  // Without shares a company is only on file through its target weight (store.holdings).
  const target = round1(parseFloat($("company-target").value));
  if (!p && !(target > 0 && target <= 100)) return problem("Give it a target weight above 0%, up to 100%.");
  const was = POSITIONS.map(x => ({ ...x }));
  if (p) p.name = name || p.t;
  else {
    const fresh = { t, name: name || t, s: 0, c: 0, target, price: null, as_of: null,
                    as_of_kind: null, source: null, col: SLICE[POSITIONS.length % SLICE.length], lock: false };
    POSITIONS.push(fresh);
    balanceAround(fresh);
    if (!(fresh.target > 0)) { POSITIONS = was; return problem("The pinned weights already take all 100%. Unpin one first."); }
  }
  $("company-ok").disabled = true;
  try {
    adopt(await saveRequest());
  } catch (err) {
    POSITIONS = was;
    editingCompany = p && POSITIONS.find(x => x.t === p.t);
    return problem("Not saved: " + err.message);
  } finally {
    $("company-ok").disabled = false;
  }
  $("dlg-company").close();
  if (p) return;
  showTab("rebalance");          // where its order and the weights that made room for it are
  openTargets();
  const input = [...document.querySelectorAll(".tgt-input")].find(i => i.dataset.for === t);
  if (input) { input.focus(); input.select(); }
}

async function removeRow(p) {
  /* Only the target weight actually lives on this row. If shares are held,
     the transactions behind them stay and the row comes straight back — say
     so rather than letting the click look like it failed. */
  const ok = await confirmDialog("Remove " + p.t + "?",
    p.s > 0
      ? p.t + " is still held, so its transactions stay and the row stays with them. " +
        "Sell the position, or strike its transactions in the Trades tab."
      : "The row and its target weight leave this portfolio. Your other portfolios are untouched.",
    "Remove");
  if (!ok) return;
  POSITIONS = POSITIONS.filter(x => x !== p);
  adopt(await saveRequest());
}

/* ---------- saving ---------- */
function holdingsPayload() {
  return POSITIONS.map(p => ({
    ticker: String(p.t || "").trim().toUpperCase(),
    name: String(p.name || "").trim(),
    target: p.target,
  }));
}
function saveRequest() { return api("/api/holdings", { holdings: holdingsPayload() }); }

function queueSave() {
  clearTimeout(saveTimer);
  $("save-note").classList.add("saving");
  $("save-note").textContent = "Saving…";
  saveTimer = setTimeout(saveHoldings, 700);
}

async function saveHoldings() {
  saveTimer = null;
  try {
    const payload = await saveRequest();
    const typing = document.activeElement && document.activeElement.classList &&
                   document.activeElement.classList.contains("tgt-input");
    if (typing || saveTimer || (typeof rebDrag !== "undefined" && rebDrag)) adoptPricesOnly(payload); else adopt(payload);
    $("save-note").classList.remove("saving");
    $("save-note").textContent = "Saved to disk.";
  } catch (err) {
    $("save-note").classList.remove("saving");
    $("save-note").textContent = "Not saved: " + err.message;
  }
}

/* ---------- target weights (prototype) ---------- */
const round1 = (x) => Math.round(x * 10) / 10;
const targetSum = () => POSITIONS.filter(p => !p.parked).reduce((a, p) => a + p.target, 0);

function absorbResidue(pool) {
  let steps = Math.round((100 - targetSum()) * 10);
  if (!steps || !pool.length) return;
  const order = pool.slice().sort((a, b) => b.target - a.target);
  const dir = steps > 0 ? 0.1 : -0.1;
  let i = 0, guard = 0;
  while (steps !== 0 && guard++ < 10000) {
    const p = order[i % order.length];
    i++;
    if (dir < 0 && p.target < 0.1) continue;
    p.target = round1(p.target + dir);
    steps += dir > 0 ? -1 : 1;
  }
}

function balanceAround(edited) {
  if (!autoBalance || edited.parked) return;
  const others = POSITIONS.filter(p => p !== edited && !p.parked);
  const free = others.filter(p => !p.lock);
  const pinned = others.reduce((a, p) => a + (p.lock ? p.target : 0), 0);
  const room = Math.max(0, 100 - pinned);
  edited.target = round1(Math.max(0, Math.min(edited.target, room)));
  if (!free.length) return;
  const rest = room - edited.target;
  const freeSum = free.reduce((a, p) => a + p.target, 0);
  if (freeSum > 0) free.forEach(p => { p.target = round1(p.target / freeSum * rest); });
  else free.forEach(p => { p.target = round1(rest / free.length); });
  absorbResidue(free);
}

function normaliseTargets() {
  const equity = POSITIONS.filter(p => !p.parked);
  const sum = targetSum();
  if (!equity.length) return;
  if (sum <= 0) {
    const even = round1(100 / equity.length);
    equity.forEach(p => { p.target = even; });
  } else {
    equity.forEach(p => { p.target = round1(p.target / sum * 100); });
  }
  absorbResidue(equity.slice());
}

const LOCK_SVG =
  '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" focusable="false">' +
  '<path d="M7.5 10.5V7a4.5 4.5 0 0 1 9 0v3.5" fill="none" stroke="currentColor" ' +
  'stroke-width="2.4" stroke-linecap="round"/>' +
  '<rect x="4" y="10.5" width="16" height="10.5" rx="2.5" fill="currentColor"/></svg>';

/* The list is kept and only brought up to date, so a save or a fetched price
   never takes the focus or a half-typed number out of it. */
function buildTargets() {
  const list = $("targets-list");
  for (const b of $("tgt-sort").querySelectorAll("button"))
    b.setAttribute("aria-pressed", String(b.dataset.sortBy === targetSort));
  /* Largest first. Among equities the order by value is the order by current
     weight, and an unpriced row counts as nothing. Ties keep the A–Z order.
     Sorted here and not on every keystroke, so a row never moves under the
     cursor while its weight is being typed. */
  const size = targetSort === "now" ? (p => p.s * (p.price || 0))
             : targetSort === "target" ? (p => p.target) : null;
  const shown = POSITIONS.filter(p => p.t && !p.parked);   // parked bonds have no target weight
  if (size) shown.sort((a, b) => size(b) - size(a));
  $("targets-none").hidden = shown.length > 0;
  $("panel-rebalance").classList.toggle("bare", !shown.length);
  const rows = new Map([...list.children].map(r => [r.dataset.t, r]));
  const same = rows.size === shown.length && shown.every(p => rows.has(p.t));
  const place = shown.map(p => {
    const row = rows.get(p.t) || document.createElement("div"), pin = (p.lock ? "Unpin " : "Pin ") + p.name;
    if (!row.dataset.t) {
      row.dataset.t = row.dataset.id = p.t;
      row.innerHTML = rebTicker(p) +
        '<span class="tr-set"><input type="number" class="tgt-input" step="0.1" min="0" max="100" value="' + p.target.toFixed(1) + '" data-for="' + esc(p.t) + '">' +
        '<button type="button" class="lock-btn" data-lock="' + esc(p.t) + '">' + LOCK_SVG + "</button></span>" +
        '<div class="track">' + trackHtml() + '<button type="button" class="rb-grab" role="slider" aria-valuemin="0" aria-valuemax="100"></button></div>' +
        '<b class="rb-pp num"></b><span class="tr-order"></span><span class="tgt-now"></span>';
    }
    row.className = "rb-row" + (p.lock ? " locked" : "");
    row.querySelector(".rb-tkr i").style.background = p.col;
    row.querySelector(".tkr").title = p.name;
    row.querySelector(".tgt-input").setAttribute("aria-label", "Target weight for " + p.name + ", percent");
    row.querySelector(".rb-grab").setAttribute("aria-label", "Target weight for " + p.name);
    const lock = row.querySelector(".lock-btn");
    lock.classList.toggle("on", Boolean(p.lock));
    lock.setAttribute("aria-pressed", String(Boolean(p.lock)));
    lock.setAttribute("aria-label", pin);
    lock.title = p.lock ? "Unpin " + p.t + " — let it move again" : "Pin " + p.t + " — hold this weight while others adjust";
    return row;
  });
  // Whoever is working in the list keeps its order until they leave it.
  if (same && (list.contains(document.activeElement) || place.every((r, i) => r === list.children[i]))) return;
  const put = () => list.replaceChildren(...place);
  if (rows.size) M.flip(list, put); else put();
}

function refreshTargets() {
  for (const input of document.querySelectorAll(".tgt-input")) {
    if (input === editingInput || input === document.activeElement) continue;
    const p = POSITIONS.find(x => x.t === input.dataset.for);
    if (!p) continue;
    const shown = p.target.toFixed(1);
    if (input.value !== shown) input.value = shown;
  }

  const sum = targetSum();
  const el = $("target-sum");
  const ok = Math.abs(sum - 100) < 0.05;
  el.classList.toggle("good", ok);
  el.classList.toggle("bad", !ok);
  el.textContent = "Total " + sum.toFixed(1) + "%" +
    (ok ? " ✓"
        : sum < 100 ? " — " + (100 - sum).toFixed(1) + "% unassigned"
                    : " — " + (sum - 100).toFixed(1) + "% over");
  $("btn-normalise").hidden = ok;
}

$("targets-list").addEventListener("input", (e) => {
  const t = e.target.dataset.for;
  if (!t) return;
  const p = POSITIONS.find(x => x.t === t);
  const v = parseFloat(e.target.value);
  p.target = Number.isFinite(v) && v >= 0 ? Math.min(v, 100) : 0;
  balanceAround(p);
  editingInput = e.target;
  if (Number.isFinite(v) && Math.abs(v - p.target) >= 0.05)
    e.target.value = p.target.toFixed(1);
  render({ keepInputs: true });
  editingInput = null;
  queueSave();
});

$("targets-list").addEventListener("click", (e) => {
  const btn = e.target.closest ? e.target.closest("[data-lock]") : null;
  if (!btn) return;
  const p = POSITIONS.find(x => x.t === btn.dataset.lock);
  if (!p) return;
  p.lock = !p.lock;
  buildTargets();
  render({ keepInputs: true });
});

$("tgt-sort").addEventListener("click", (e) => {
  const by = e.target.dataset.sortBy;
  if (!by) return;
  targetSort = by;
  localStorage.setItem("targetSort", by);
  buildTargets();
  render({ keepInputs: true });
});

$("auto-balance").addEventListener("change", (e) => {
  autoBalance = e.target.checked;
  if (autoBalance) normaliseTargets();
  buildTargets();
  render({ keepInputs: true });
  queueSave();
});
$("btn-normalise").addEventListener("click", () => {
  normaliseTargets();
  buildTargets();
  render({ keepInputs: true });
  queueSave();
});
$("btn-even").addEventListener("click", () => {
  const equity = POSITIONS.filter(p => !p.parked);
  if (!equity.length) return;
  const even = round1(100 / equity.length);
  equity.forEach(p => { p.target = even; });
  absorbResidue(equity.slice());
  buildTargets();
  render({ keepInputs: true });
  queueSave();
});

/* ---------- rebalance engine (prototype) ---------- */
const MIN_TRADE = 0;

function parseMoney(text) {
  const s = String(text).replace(/[$,\s]/g, "");
  if (s === "") return 0;
  const n = parseFloat(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}
function rebalanceMode() {
  const el = document.querySelector('input[name="mode"]:checked');
  return el ? el.value : "contribute";
}

function planContribute(rows, C) {
  const Vc = stateTotal(rows) + C;
  let alloc = rows.map(r => ({ ...r, g: r.target / 100 * Vc - r.v, x: 0 }));
  const pos = alloc.filter(a => a.g > 0);
  if (!pos.length)
    return { trades: alloc, blocked: "Every position is at or over target — there is nothing to buy without selling. Switch to Full mode." };
  const G = pos.reduce((a, p) => a + p.g, 0);
  if (G >= C) {
    let lo = 0, hi = Math.max(...pos.map(p => p.g));
    for (let i = 0; i < 200; i++) {
      const mid = (lo + hi) / 2;
      if (pos.reduce((a, p) => a + Math.max(0, p.g - mid), 0) > C) lo = mid; else hi = mid;
    }
    alloc.forEach(a => { a.x = a.g > 0 ? Math.max(0, a.g - hi) : 0; });
  } else {
    const E = (C - G) / pos.length;
    pos.forEach(a => { a.x = a.g + E; });
  }
  return { trades: alloc };
}

function planFull(rows, C) {
  const Vc = stateTotal(rows) + C;
  return { trades: rows.map(r => {
    const x = r.target / 100 * Vc - r.v;
    return { ...r, g: x, x };
  }) };
}

function quantise(trades, floorBuys) {
  return trades.map(t => {
    let sh = 0;
    if (t.x !== 0 && t.price) {
      const raw = Math.abs(t.x) / t.price * 10000;
      sh = (floorBuys && t.x > 0 ? Math.floor(raw) : Math.round(raw)) / 10000;
    }
    const amt = Math.round(sh * (t.price || 0) * 100) / 100;
    return { ...t,
      buySh: t.x > 0 ? sh : 0, sellSh: t.x < 0 ? sh : 0,
      buyAmt: t.x > 0 ? amt : 0, sellAmt: t.x < 0 ? amt : 0 };
  });
}

/* The plan for the amount and mode on screen. `stop` says why there is none:
   "empty" (nothing priced), "amount" (not a number), "targets" (all zero),
   "nothing" (Contribute with no money). Targets that do not add up to 100 are
   read as proportions; `sum` is what they added up to. */
function currentPlan() {
  const C = parseMoney($("contrib").value), kind = rebalanceMode(), all = computed().rows;
  const rows = all.filter(r => r.priced && !r.parked);   // parked bonds are outside allocation
  const sum = rows.reduce((a, p) => a + p.target, 0);
  const plan = { C, kind, all, rows, sum, held: stateTotal(rows), trades: null, blocked: null };
  plan.stop = !rows.length ? "empty" : C === null ? "amount" : sum <= 0 ? "targets" : C === 0 && kind === "contribute" ? "nothing" : null;
  if (!plan.stop) Object.assign(plan, makeTrades(rows, sum, C, kind));
  return plan;
}
function makeTrades(rows, sum, C, kind) {
  const scaled = Math.abs(sum - 100) < 0.05 ? rows : rows.map(r => ({ ...r, target: r.target / sum * 100 }));
  const made = kind === "contribute" ? planContribute(scaled, C) : planFull(scaled, C);
  return { trades: quantise(made.trades, kind === "contribute"), blocked: made.blocked };
}

/* Everything on the Rebalance tab, and nothing else: what a slider or a dragged
   target needs many times a second. */
function refreshRebalance() {
  refreshTargets();
  renderPreview();
}

function renderPreview() {
  const box = $("reb-example");
  const plan = currentPlan(), { C, kind, all, rows, held } = plan;
  const parkedN = all.filter(r => r.parked).length;
  if (typeof renderRebalance === "function") renderRebalance(plan);   // rebalance.js: the tiles

  $("mode-note").textContent = kind === "contribute"
    ? "Contribute distributes the amount across the deepest underweights and sells nothing. No sale, no taxable event."
    : "Full may sell overweights to fund the buys. Every sale is a taxable event and fixes part of your realised profit for the year.";

  $("base-existing").textContent = money(held);
  $("base-contrib").textContent = money(C === null ? 0 : C);
  $("base-total").textContent = $("base-sum").textContent = money(held + (C === null ? 0 : C));

  const head = (t) => '<div class="card-title">' + t + "</div>";

  if (plan.stop === "empty") {
    rebFill(box, head("Plan") +
      '<p class="reb-preview-note">Nothing to plan with yet. Add holdings with a share ' +
      "count and an average price, and let the prices land.</p>");
    return;
  }
  if (plan.stop === "amount") {
    rebFill(box, head("Plan") +
      '<p class="reb-preview-note">That is not an amount. Type a number such as ' +
      '<span class="num">1000</span> or <span class="num">$1,000.00</span>, ' +
      "or clear the field to rebalance only the capital you already hold.</p>");
    return;
  }

  const tgtSum = plan.sum;
  let scaleNote = "";
  if (plan.stop === "targets") {
    rebFill(box, head("Plan") +
      '<div class="reb-warn">Every target weight is <strong>0%</strong>, so there is ' +
      "nothing to aim at. Give at least one position a weight — or press " +
      "<strong>Even split</strong>.</div>");
    return;
  }
  if (Math.abs(tgtSum - 100) >= 0.05) {
    scaleNote = " Targets add up to " + tgtSum.toFixed(1) +
      "%, so they are read as proportions and scaled to 100% for this plan — " +
      "each one counts for " + (100 / tgtSum).toFixed(2) + "× what it says.";
  }
  if (plan.stop === "nothing") {
    rebFill(box, head("Plan") +
      '<p class="reb-preview-note">Nothing to distribute. Contribute mode only ' +
      "spends new money, and none was entered. To rebalance the " + money(held) +
      " already on the portfolio, switch to Full — closing a gap without new money " +
      "means selling something, and that is a taxable event.</p>");
    return;
  }

  const q = plan.trades;
  const buys = q.filter(t => t.buySh > 0).sort((a, b) => b.buyAmt - a.buyAmt);
  const sells = q.filter(t => t.sellSh > 0).sort((a, b) => b.sellAmt - a.sellAmt);
  const totB = buys.reduce((a, t) => a + t.buyAmt, 0);
  const totS = sells.reduce((a, t) => a + t.sellAmt, 0);

  const rowHtml = (t, amt, sh) =>
    "<tr><td>" + esc(t.t) + "</td>" +
    '<td class="' + (amt < 0 ? "loss" : "") + '">' + money(amt, amt < 0) + "</td>" +
    '<td class="more">' + shares(sh) + (sh === 0 ? "" : " sh") + "</td></tr>";

  const MAX_ROWS = 8;
  const lines = [];
  for (const t of sells.slice(0, MAX_ROWS)) lines.push(rowHtml(t, -t.sellAmt, t.sellSh));
  for (const t of buys.slice(0, Math.max(0, MAX_ROWS - lines.length)))
    lines.push(rowHtml(t, t.buyAmt, t.buySh));
  const everything = [...sells, ...buys];
  const truncated = everything.length > Math.min(lines.length, everything.length);
  const hidden = everything.slice(Math.min(lines.length, everything.length));
  if (truncated && !previewExpanded) {
    const hAmt = hidden.reduce((a, t) => a + t.buyAmt + t.sellAmt, 0);
    lines.push('<tr><td colspan="3"><button type="button" class="more-btn" id="reb-more-toggle">' +
               "…and " + hidden.length + " more · " + money(hAmt) + " — show all</button></td></tr>");
  } else if (truncated && previewExpanded) {
    for (const t of hidden) {
      if (t.sellSh > 0) lines.push(rowHtml(t, -t.sellAmt, t.sellSh));
      else lines.push(rowHtml(t, t.buyAmt, t.buySh));
    }
    lines.push('<tr><td colspan="3"><button type="button" class="more-btn" id="reb-more-toggle">Show fewer</button></td></tr>');
  }
  lines.push('<tr class="total"><td>Total</td><td>' +
             money(totB - totS, totB - totS < 0) + "</td><td></td></tr>");

  let note;
  if (plan.blocked) note = plan.blocked;
  else if (kind === "contribute")
    note = "Deploys " + money(totB) + " of " + money(C) +
           (C - totB >= 0.005 ? " — " + money(C - totB) + " unspent after rounding to 4 dp" : "") +
           " · sells nothing. Deepest underweights are funded first, ending at an equal shortfall.";
  else
    note = (C === 0
             ? "Rebalances the " + money(held) + " already held, adding nothing. "
             : "Rebalances " + money(held) + " held plus " + money(C) + " added. ") +
           "Buys " + money(totB) + " across " + buys.length + (buys.length === 1 ? " position" : " positions") +
           " · sells " + money(totS) + " across " + sells.length + (sells.length === 1 ? " position" : " positions") +
           " — selling is a taxable event. Every position lands on its target weight.";
  if (all.length > rows.length + parkedN)
    note += " " + (all.length - rows.length - parkedN) + " unpriced position" +
            (all.length - rows.length - parkedN === 1 ? " is" : "s are") + " left out of the plan.";
  if (parkedN)
    note += " " + parkedN + " parked bond" + (parkedN === 1 ? "" : "s") +
            " sit outside these weights and are never traded by a plan.";

  const title = kind === "contribute"
    ? "Plan — contribute " + money(C)
    : (C === 0 ? "Plan — rebalance held capital, nothing added"
               : "Plan — full, contributing " + money(C));

  rebFill(box, head(title) +
    "<table><tbody>" + lines.join("") + "</tbody></table>" +
    '<p class="reb-preview-note">' + note + scaleNote + "</p>");
}
$("reb-example").addEventListener("click", (e) => {
  if (e.target.id !== "reb-more-toggle") return;
  previewExpanded = !previewExpanded;
  renderPreview();
  $("reb-more-toggle").focus();        // the list was written anew, its button with it
});


/* ---------- price snapshot line ---------- */
/* The banner can be closed, but only for the problem it was closed on: a
   different one, or the same one coming back after it cleared, shows again. */
let bannerProblem = "", bannerDismissed = "";

function renderSnapshot() {
  const s = SERVER.snapshot;
  const el = $("snapshot-status");
  const banner = $("offline-banner");
  el.classList.remove("stale", "bad");
  banner.classList.remove("bad");

  if (s.status === "fetching") el.textContent = "Fetching prices…";
  else if (s.status === "never") el.textContent = "Price snapshot: none yet";
  else if (s.status === "failed") {
    el.textContent = "Price fetch failed — last known prices";
    el.classList.add("bad");
  } else {
    el.textContent = "Price snapshot: " + whenText(s.fetched_at);
    if (s.status === "partial") el.classList.add("stale");
  }

  const fetchBtn = $("btn-fetch");
  fetchBtn.disabled = s.status === "fetching";
  fetchBtn.textContent = s.status === "fetching" ? "Fetching…" : "Fetch prices";

  bannerProblem = s.status === "failed" ? "failed" : (s.unpriced || []).join(", ");
  if (!bannerProblem) bannerDismissed = "";
  banner.hidden = !bannerProblem || bannerProblem === bannerDismissed;
  $("banner-fetch").disabled = s.status === "fetching";
  if (s.status === "failed") {
    banner.classList.add("bad");
    $("offline-banner-text").innerHTML =
      "<strong>The price fetch failed.</strong> " + s.notes.join(" · ") +
      ". Check the connection and press Fetch prices. Until it works, totals use the " +
      "last prices fetched and a position with no price at all is left out of them.";
  } else if (bannerProblem) {
    $("offline-banner-text").innerHTML =
      "<strong>No price for " + bannerProblem + ".</strong> " +
      "Its value is left out of the totals. Press Fetch prices to ask again. If it is " +
      "still missing after that, the price source does not know this symbol — " +
      "strike its transactions on the Trades tab and record them under the right one.";
  }
}

/* ---------- render ---------- */
function render(opts) {
  if (!SERVER) return;
  const state = computed();
  renderSnapshot();
  renderHeader(state);
  renderTransactions();
  if (!opts || !opts.keepInputs) buildTargets();
  refreshRebalance();
  if (typeof afterRender === "function") afterRender(state);   // company.js
  if (typeof renderOverview === "function") renderOverview(state);   // overview.js
  if (typeof renderHoldings === "function") renderHoldings(state);   // holdings.js
  if (typeof renderWatchlist === "function") renderWatchlist();   // watchlist.js
  if (typeof renderCalendar === "function") renderCalendar();     // calendar.js
  if (typeof refreshPerformance === "function") refreshPerformance();   // performance.js
}

/* ---------- tabs ---------- */
const TABS = ["overview", "rebalance", "holdings", "tx"];
const KIND_LABEL = { buy: "BUY", sell: "SELL", split: "SPLIT", income: "INCOME" };

function showTab(name, fromHistory) {
  for (const n of TABS) {
    const tab = $("tab-" + n), panel = $("panel-" + n);
    const on = n === name;
    tab.setAttribute("aria-selected", on ? "true" : "false");
    panel.hidden = !on;
  }
  if (name === "holdings" && typeof renderHoldings === "function") renderHoldings();   // it is only drawn while open
  if (!fromHistory) navPush(name);
  window.dispatchEvent(new CustomEvent("tabshown", { detail: name }));   // screens play their entrance when they are first seen
}

/* ---------- history ----------
   Every screen has an address (#/holdings, #/company/AVGO/outlook), so the
   browser's Back and Forward buttons and a two-finger swipe on a Mac move
   between the screens you have been on. shell.js listens for popstate. */
function navUrl(name) {
  if (name !== "company" || typeof COMPANY === "undefined" || !COMPANY) return "#/" + name;
  return "#/company/" + encodeURIComponent(COMPANY) +
    (typeof COMPANY_TAB !== "undefined" && COMPANY_TAB !== "overview" ? "/" + COMPANY_TAB : "");
}
function navPush(name) {
  const url = navUrl(name);
  if (location.hash === url) return;
  try { history.pushState(null, "", url); } catch (e) { /* file:// or an odd embed */ }
}

/* The name to show in a table: Polish treasury bonds are long ("Obligacje
   skarbowe TOS0329 (3-letnie, 4,65%)"), and the series code is all that is needed. */
function shortName(name) {
  const m = /^Obligacje\s+(?:skarbowe\s+)?(\S+)/i.exec(name || "");
  return m ? m[1] : name;
}
TABS.forEach(n => $("tab-" + n).addEventListener("click", () => showTab(n)));

/* ---------- portfolios ---------- */
function renderMenu() {
  const menu = $("pf-menu");
  menu.textContent = "";
  for (const pf of SERVER.portfolios) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "pf-item" + (pf.id === SERVER.active ? " active" : "");
    item.setAttribute("role", "option");
    item.setAttribute("aria-selected", String(pf.id === SERVER.active));
    const name = document.createElement("span");
    name.textContent = pf.name;
    const count = document.createElement("span");
    count.className = "count";
    count.textContent = pf.count + (pf.count === 1 ? " holding" : " holdings");
    item.append(name, count);
    item.addEventListener("click", async () => {
      closeMenu();
      if (pf.id !== SERVER.active) {
        const next = await api("/api/portfolios/activate", { id: pf.id });
        POSITIONS = [];   // only once the answer is here: a failed request keeps the screen
        adopt(next);
      }
    });

    if (SERVER.portfolios.length > 1) {
      const kill = document.createElement("button");
      kill.type = "button";
      kill.className = "kill";
      kill.textContent = "×";
      kill.title = "Delete " + pf.name;
      kill.setAttribute("aria-label", "Delete portfolio " + pf.name);
      kill.addEventListener("click", async (e) => {
        e.stopPropagation();
        closeMenu();
        const ok = await confirmDialog("Delete “" + pf.name + "”?",
          pf.count
            ? "Its " + pf.count + " holding" + (pf.count === 1 ? "" : "s") +
              " and the average prices you typed in are deleted for good. This cannot be undone."
            : "The portfolio is empty. This cannot be undone.",
          "Delete portfolio");
        if (ok) { const next = await api("/api/portfolios/delete", { id: pf.id }); POSITIONS = []; adopt(next); }
      });
      item.appendChild(kill);
    }
    menu.appendChild(item);
  }

  const sep = document.createElement("div");
  sep.className = "pf-sep";
  menu.appendChild(sep);

  const rename = document.createElement("button");
  rename.type = "button";
  rename.className = "pf-item";
  rename.textContent = "Rename this portfolio…";
  rename.addEventListener("click", async () => {
    closeMenu();
    const name = await nameDialog("Rename portfolio", SERVER.active_name);
    if (name) adopt(await api("/api/portfolios/rename", { id: SERVER.active, name }));
  });

  const add = document.createElement("button");
  add.type = "button";
  add.className = "pf-item";
  add.textContent = "+ New portfolio…";
  add.addEventListener("click", async () => {
    closeMenu();
    const name = await nameDialog("New portfolio", "");
    if (name) { const next = await api("/api/portfolios", { name }); POSITIONS = []; adopt(next); }
  });

  menu.append(rename, add);
}
function openMenu() {
  renderMenu();
  $("pf-menu").hidden = false;
  $("pf-button").setAttribute("aria-expanded", "true");
}
function closeMenu() {
  $("pf-menu").hidden = true;
  $("pf-button").setAttribute("aria-expanded", "false");
}

/* ---------- dialogs ---------- */
function confirmDialog(title, body, okLabel) {
  const dlg = $("dlg-confirm");
  $("dlg-confirm-title").textContent = title;
  $("dlg-confirm-body").textContent = body;
  $("confirm-ok").textContent = okLabel || "Delete";
  return new Promise(resolve => {
    dlg.addEventListener("close", () => resolve(dlg.returnValue === "ok"), { once: true });
    dlg.showModal();
  });
}
$("confirm-cancel").addEventListener("click", () => $("dlg-confirm").close("cancel"));

function nameDialog(title, value) {
  const dlg = $("dlg-name");
  $("dlg-name-title").textContent = title;
  const input = $("name-input");
  input.value = value || "";
  return new Promise(resolve => {
    dlg.addEventListener("close",
      () => resolve(dlg.returnValue === "ok" ? input.value.trim() : null), { once: true });
    dlg.showModal();
    input.focus();
    input.select();
  });
}
$("name-cancel").addEventListener("click", () => $("dlg-name").close("cancel"));
/* Enter must save: inside a dialog form the first submit button is what Enter
   presses, and that is Cancel. */
$("name-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && $("name-input").value.trim()) {
    e.preventDefault();
    $("dlg-name").close("ok");
  }
});

/* ---------- price fetching ---------- */
async function fetchPrices() {
  const btn = $("btn-fetch");
  btn.disabled = true;
  btn.textContent = "Fetching…";
  try {
    adopt(await api("/api/prices/refresh", {}), { keepInputs: true });
  } catch (err) {
    $("snapshot-status").textContent = "Fetch failed: " + err.message;
    $("snapshot-status").classList.add("bad");
  } finally {
    btn.disabled = false;
    btn.textContent = "Fetch prices";
  }
}

/* The startup fetch is already running on the server while this page loads,
   so wait it out rather than making anyone press a button for it. */
async function followStartupFetch() {
  for (let i = 0; i < 20; i++) {
    if (!SERVER || SERVER.snapshot.status !== "fetching") return;
    await new Promise(r => setTimeout(r, 700));
    adopt(await api("/api/state"), { keepInputs: true });
  }
}

/* ---------- wiring ---------- */

function setAllocMode(withBonds) {
  allocWithBonds = withBonds;
  localStorage.setItem("allocWithBonds", withBonds ? "1" : "0");
  render({ keepInputs: true });
}
$("alloc-equities").addEventListener("click", () => setAllocMode(false));
$("alloc-wealth").addEventListener("click", () => setAllocMode(true));

/* ---------- "?" tooltips ---------- */
(function () {
  const tip = $("help-tip");
  const show = (el) => {
    tip.textContent = el.dataset.tip;
    const r = el.getBoundingClientRect();
    tip.dataset.on = "1";
    const w = tip.offsetWidth, h = tip.offsetHeight;
    const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8));
    const top = r.bottom + 8 + h > window.innerHeight ? r.top - h - 8 : r.bottom + 8;
    tip.style.left = left + "px";
    tip.style.top = top + "px";
  };
  document.querySelectorAll(".help[title]").forEach((el) => {
    el.dataset.tip = el.getAttribute("title");
    el.removeAttribute("title");          // or the browser draws its own as well
    el.tabIndex = 0;
    el.setAttribute("aria-label", el.dataset.tip);
    el.addEventListener("mouseenter", () => show(el));
    el.addEventListener("focus", () => show(el));
    el.addEventListener("mouseleave", () => { tip.dataset.on = "0"; });
    el.addEventListener("blur", () => { tip.dataset.on = "0"; });
  });
})();

$("btn-fetch").addEventListener("click", fetchPrices);
$("banner-fetch").addEventListener("click", fetchPrices);
$("banner-close").addEventListener("click", () => {
  bannerDismissed = bannerProblem;
  $("offline-banner").hidden = true;
});

$("btn-add-company").addEventListener("click", () => companyDialog(null));
$("company-form").addEventListener("submit", saveCompany);
$("company-cancel").addEventListener("click", () => $("dlg-company").close());
$("company-remove").addEventListener("click", () => { const p = editingCompany; $("dlg-company").close(); removeRow(p); });
$("btn-edit-targets").addEventListener("click", () => { showTab("rebalance"); openTargets(); });
document.querySelectorAll('input[name="mode"]').forEach(r =>
  r.addEventListener("change", () => { previewExpanded = false; renderPreview(); }));
$("contrib").addEventListener("input", () => {
  previewExpanded = false;
  refreshRebalance();
});
$("pf-button").addEventListener("click", () => {
  $("pf-menu").hidden ? openMenu() : closeMenu();
});
document.addEventListener("click", (e) => {
  if (!$("pf-menu").hidden && !e.target.closest(".switcher")) closeMenu();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenu(); });
window.addEventListener("beforeunload", () => { if (saveTimer) saveHoldings(); });

/* The server cannot see a closed tab, so an open one checks in. Stop checking
   in — close the page — and it shuts itself down a while later. */
setInterval(() => { fetch("/api/ping").catch(() => {}); }, 60000);

(async function boot() {
  const first = await api("/api/state");
  // The other screens are scripts after this one: a quick answer must not draw before they are in.
  if (document.readyState === "loading") await new Promise(go => document.addEventListener("DOMContentLoaded", go, { once: true }));
  adopt(first);
  await followStartupFetch();
  /* "ok" with a holding unpriced means the ledger gained a company since the
     last fetch, so it was never asked for. Ask, instead of reporting a miss. */
  if (SERVER.snapshot.status === "ok" && SERVER.snapshot.unpriced.length) fetchPrices();
})();
