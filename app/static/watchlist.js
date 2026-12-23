"use strict";

/* Watchlist tab: companies you have researched but the active portfolio does
   not hold. Nothing here is typed: the server reads the research folder
   (app/vault.py) and sends every researched company with each /api/state, as
   SERVER.research, flagged `held` and `hidden`. The watchlist is the rows with
   neither. Writing an analysis adds a company; buying it moves it to Overview;
   Hide is the one thing stored, for a company looked at and set aside.

   Loaded after app.js (TABS, showTab, SERVER, api, adopt, money, stampText,
   SLICE) and company.js (openCompany, esc, statusBadge). The tab stays hidden
   when no research folder is configured, so the app without one looks as it
   always did. */

let WATCH_SHOW_HIDDEN = false;

/* What each sorted column reads (sortRows in app.js). `first` is the order one
   click gives: cheapest, best thesis, soonest review, latest analysis. A company
   with nothing in the column goes to the bottom either way. */
const THESIS_ORDER = { confirmed: 0, weakened: 1, decide: 2, broken: 3 };
const WATCH_COLUMNS = {
  name:     { get: c => c.name, text: true },
  price:    { get: c => c.price, first: "asc" },
  thesis:   { get: c => THESIS_ORDER[c.status], first: "asc" },
  review:   { get: c => c.next_review || null, text: true },
  analysed: { get: c => c.analysed || null, text: true, first: "desc" },
};
wireSorting("watch", WATCH_COLUMNS, renderWatchlist);

TABS.push("watch");
$("tab-watch").addEventListener("click", () => showTab("watch"));

function researchList() {
  return (SERVER && SERVER.research) || { enabled: false, companies: [] };
}

/* One researched company by ticker, or undefined. company.js asks this too. */
function researched(ticker) {
  return researchList().companies.find(c => c.ticker === ticker);
}

function analysisLink(ticker, label) {
  return '<a class="btn watch-analysis" href="/vault/' + encodeURIComponent(ticker) + '/" target="_blank" rel="noopener"' +
    ' title="The full analysis from your research folder, in a new tab">' + esc(label || "Full analysis ↗") + "</a>";
}

function renderWatchlist() {
  const research = researchList();
  $("tab-watch").hidden = !research.enabled;
  if (!research.enabled) return;

  const notHeld = research.companies.filter(c => !c.held);
  const watched = notHeld.filter(c => !c.hidden);
  const hidden = notHeld.filter(c => c.hidden);
  const held = research.companies.length - notHeld.length;
  $("tab-watch-count").textContent = watched.length;

  // The colour goes with the company, not with the place sorting gives it, and
  // the set-aside ones stay below the rest.
  const colour = new Map(watched.concat(hidden).map((c, i) => [c.ticker, SLICE[i % SLICE.length]]));
  const rows = sortRows("watch", watched, WATCH_COLUMNS)
    .concat(WATCH_SHOW_HIDDEN ? sortRows("watch", hidden, WATCH_COLUMNS) : []);
  paintSortHeaders("watch");
  $("watch-tbody").innerHTML = rows.length ? rows.map(c => watchRow(c, colour.get(c.ticker))).join("") :
    '<tr><td></td><td colspan="6" class="hint watch-empty">' +
    (research.companies.length ? "You hold every company you have researched." :
      "No researched companies yet. Each <code>&lt;TICKER&gt;/index.html</code> in the research folder becomes one row.") +
    "</td></tr>";

  const parts = [];
  if (held) parts.push(held + " researched " + (held === 1 ? "company you hold is" : "companies you hold are") + " on Overview.");
  if (hidden.length) parts.push('<button type="button" class="linklike" id="watch-toggle-hidden">' +
    (WATCH_SHOW_HIDDEN ? "Hide the " + hidden.length + " set aside" : "Show " + hidden.length + " set aside") + "</button>");
  $("watch-note").innerHTML = parts.join(" ");
  const toggle = $("watch-toggle-hidden");
  if (toggle) toggle.addEventListener("click", () => { WATCH_SHOW_HIDDEN = !WATCH_SHOW_HIDDEN; renderWatchlist(); });
}

function watchRow(c, col) {
  const priced = c.price !== null && c.price !== undefined;
  const thesis = c.status ? statusBadge(c.status, c.status_label) :
    c.has_profile ? '<span class="pending">no status</span>' :
    '<span class="pending" title="The short profile (profil.json) is written by the analysis skill">full analysis only</span>';
  const analysed = c.analysed ? esc(c.analysed) + '<span class="sub num">' + c.events + (c.events === 1 ? " event" : " events") + "</span>" : "—";
  return '<tr data-t="' + esc(c.ticker) + '"' + (c.hidden ? ' class="watch-hidden"' : "") + ">" +
    '<td class="rail"><i style="background:' + col + '"></i></td>' +
    '<td class="holding"><button type="button" class="watch-open" data-act="open" title="Company view">' +
      '<div class="co"><span class="co-avatar" style="background:' + col + '">' + esc(c.ticker.slice(0, 2)) + "</span>" +
      '<span class="co-text"><span class="t">' + esc(c.name) + '</span><span class="n">' + esc(c.ticker) + "</span></span></div></button></td>" +
    '<td class="num">' + (priced ? money(c.price) + '<span class="sub num">' + esc(stampText(c)) + "</span>" : '<span class="pending">no price</span>') + "</td>" +
    "<td>" + thesis + "</td>" +
    '<td class="num">' + (c.next_review ? esc(c.next_review) : "—") + "</td>" +
    '<td class="num">' + analysed + "</td>" +
    '<td class="watch-actions">' + analysisLink(c.ticker) +
      '<button type="button" class="btn" data-act="' + (c.hidden ? "unhide" : "hide") + '">' + (c.hidden ? "Put back" : "Hide") + "</button></td>" +
    "</tr>";
}

$("watch-tbody").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-act]");
  const tr = e.target.closest("tr[data-t]");
  if (!btn || !tr) return;
  const ticker = tr.dataset.t;
  if (btn.dataset.act === "open") return openCompany(ticker, "watch");
  btn.disabled = true;
  try {
    adopt(await api("/api/watch/hide", { ticker, hidden: btn.dataset.act === "hide" }));
  } catch (err) {
    btn.disabled = false;
    $("watch-note").textContent = "Could not save: " + err.message;
  }
});
