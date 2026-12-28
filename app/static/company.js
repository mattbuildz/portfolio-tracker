/* Company view: one company at a time. The page is a header with the position,
   then a rail of figures beside one large chart that turns into the history of
   the figure you press, and below them tiles opened one at a time: the thesis on
   its scale, risks, the outlook, the call, news, filings, sources.

   Loaded after app.js and leans on it: $, api, SERVER, computed, money, pct,
   TABS, showTab, and on motion.js. The charts are in price.js, the filed numbers
   in financials.js, the report and the sources in report.js. The profile is a
   JSON file the app only displays; it is written elsewhere (by hand, or by
   whatever research workflow you use) and may miss any field, which is why every
   value from it is escaped (strings) or coerced with Number() (figures) before it
   touches the page. */

let COMPANY = null;           // ticker on screen
let PROFILE = null;           // its profile, null when it has none, undefined while loading
let TRANSCRIPT = null;        // {overview, doc, query, busy, error}; overview is null while loading, false when it failed
let COMPANY_FROM = "overview"; // the tab the back button returns to
let COMPANY_TAB = "overview";  // what the address says: overview, financials, outlook, report or sources
let CO_NEWS = null;            // {important, pending, …} of this company, once counted
let CO_FAILED = false;         // the profile could not be loaded, which is not the same as having none
let CO_OPEN = null;            // the open tile, or null
const STAGE = { on: "", chart: null };   // the figure pressed and its chart
const CO = M.scope();          // this screen's motion: starts afresh with every company opened

const esc = (s) => String(s === null || s === undefined ? "" : s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/* A figure from the profile, as a number whatever the file holds. */
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const numOrNull = (v) => (v === null || v === undefined || v === "" ? null : num(v));

/* A profile may set "lang": "pl". Its sections then render with these labels
   and with Polish number formats (5,83 mld $); the rest of the app stays in
   English. Keys are the English labels, so a missing entry falls back to them. */
const PROFILE_LABELS = {
  pl: {
    "company profile as of": "profil spółki na", "Thesis status": "Status tezy", "reviewed": "przegląd",
    "next review": "następny przegląd", "loading the company profile": "wczytuję profil spółki",
    "Last price": "Ostatni kurs", "Weight / target": "Waga / cel", "Unrealised profit": "Niezrealizowany zysk",
    "no quote": "brak notowania", "fetch prices to value it": "pobierz ceny, żeby wycenić", "no target": "brak celu",
    "no drift to show": "brak odchylenia", "drift": "odchylenie", "over target": "powyżej celu",
    "under target": "poniżej celu", "on target": "w celu", "vs your average price": "względem twojej średniej ceny",
    "Thesis": "Teza", "why hold it": "dlaczego to trzymasz", "Next checkpoint": "Następny punkt kontrolny",
    "Source": "Źródło", "Scorecard": "Scorecard", "What has to stay true": "Co musi pozostać prawdą",
    "the conditions the thesis rests on": "warunki, na których stoi teza", "Risks": "Ryzyka",
    "what could make this wrong": "co może sprawić, że teza się nie obroni",
    "Situation at a glance": "Sytuacja w skrócie", "as of": "stan na", "What it sells": "Co sprzedaje",
    "Last quarter": "Ostatni kwartał", "reported on": "raport z", "reported": "wynik", "Reported": "Wynik", "Guided": "Prognoza",
    "Consensus": "Konsensus", "y/y": "r/r", "guidance": "prognoza", "Revenue growth": "Wzrost przychodu",
    "What the price pays": "Za co płacisz w cenie", "Balance sheet and cash": "Bilans i gotówka", "Next": "Dalej",
    "What changed": "Co się zmieniło", "since": "od", "Plan": "Plan",
    "beat": "powyżej", "watch": "uwaga", "miss": "poniżej", "in line": "zgodnie",
    "Guidance track record": "Prognozy zarządu kontra wyniki", "Revenue guided": "Prognoza przychodu",
    "EPS guided": "Prognoza EPS", "pending": "czeka", "guided range": "zakres prognozy",
    "above the top": "powyżej górnej granicy", "inside": "w zakresie", "below": "poniżej",
    "Annual revenue outlook, one step per update": "Prognoza przychodu na rok, krok po kroku",
    "not reported yet": "jeszcze bez wyniku",
    "Reading between the lines": "Między wierszami", "what the outlook needs": "czego wymaga prognoza",
    "benchmark": "próg", "It stops being true if…": "Teza przestaje być prawdziwa, jeśli…", "Check": "Sprawdź",
    "Now": "Teraz", "thesis": "teza", "triggered": "spełniony", "not triggered": "niespełniony",
    "confirmed": "potwierdzona", "weakened": "osłabiona", "broken": "złamana", "decide": "do decyzji",
    "Open disputes — two readings of the same facts": "Otwarte spory — dwa odczyty tych samych faktów",
    "Reading A": "Odczyt A", "Reading B": "Odczyt B", "What is not known": "Czego nie wiadomo",
    "Earnings call": "Konferencja wynikowa", "held": "odbyła się", "what was said, in short": "co padło, w skrócie",
    "revenue": "przychód", "computed Q4": "Q4 wyliczony", "gross margin, right axis": "marża brutto, prawa oś",
    "gross margin": "marża brutto", "company guidance": "prognoza spółki",
    "computed: year minus three quarters": "wyliczony: rok minus trzy kwartały", "range": "zakres",
    "low–high forecast": "rozpiętość prognoz",
    "Overview": "Przegląd", "Outlook": "Przyszłość",
    "Business": "Biznes", "what it does and sells today": "co robi i co sprzedaje dziś", "Segments": "Segmenty",
    "Customers": "Klienci", "Moat": "Przewaga", "Competitors": "Konkurenci", "Partners": "Partnerzy",
    "Management": "Zarząd", "who runs it and whether they deliver": "kto rządzi i czy dowozi",
    "Shareholders and backlog": "Akcjonariusze i backlog", "capital returns, dilution, order book": "zwrot kapitału, rozwodnienie, portfel zamówień",
    "What it does for shareholders": "Co robi dla akcjonariuszy", "Backlog and order visibility": "Backlog i widoczność zamówień",
    "Track record": "Wyniki w latach", "does it hold up over the years": "czy trzyma się latami",
    "Financials": "Finanse", "cash, debt, dilution": "gotówka, dług, rozwodnienie",
    "Signals": "Sygnały", "competition and what the market may misread": "konkurencja i co rynek może źle czytać",
    "signal:roadmap": "Zapowiedź zarządu", "signal:competitor": "Konkurencja", "signal:misread": "Co rynek może źle czytać",
    "Consensus for the coming years": "Konsensus na kolejne lata", "Market and demand": "Rynek i popyt",
    "what demand for the product rests on": "na czym stoi popyt na produkt", "How the company is changing": "Jak firma się zmienia",
    "new products, new markets, management's roadmap": "nowe produkty, nowe rynki, zapowiedzi zarządu",
    "Acquisitions": "Przejęcia", "what it bought and why": "co kupiła i po co", "why": "Po co", "what shows so far": "Co już widać",
    "Report": "Raport", "Sources": "Źródła", "Gist": "Sedno", "min read": "min czytania",
    "In this report": "W tym raporcie", "No report yet": "Brak raportu",
    "The report is written with the full analysis.": "Raport powstaje razem z pełną analizą.",
    "Company and regulator documents": "Dokumenty spółki i regulatora", "Analysts and press": "Analitycy i prasa",
    "From your vault": "Z twojego vaulta", "Read, not cited": "Przeczytane, niecytowane",
    "Open source ↗": "Otwórz źródło ↗", "Show in sources": "Pokaż w źródłach", "Cited in": "Cytowane w",
    "accessed": "dostęp", "Trust": "Zaufanie", "Original quote": "Cytat z oryginału", "Definition": "Wyjaśnienie",
    "How much to trust a source": "Jak bardzo ufać źródłu",
    "Filing or the company's own release": "Zgłoszenie SEC albo komunikat spółki",
    "Named analyst at an institution": "Analityk z nazwiskiem i instytucją", "Large financial portal": "Duży portal finansowy",
    "More documents": "Dalsze dokumenty", "Blog or aggregator": "Blog lub agregator", "This profile lists no sources.": "Ten profil nie podaje źródeł.",
  },
};
const lang = () => (PROFILE && PROFILE.lang) || "en";
const say = (en) => (PROFILE_LABELS[lang()] || {})[en] || en;

/* A figure with a decimal point, or a decimal comma in a Polish profile. */
const dec = (v, dp) => { const s = num(v).toFixed(dp); return lang() === "pl" ? s.replace(".", ",") : s; };
/* Billions in, "$29.6B" (or "29,6 mld $") out; dollars in, "$3.30" (or "3,30 $"). */
const bn = (b, dp) => lang() === "pl" ? dec(b, dp) + " mld $" : "$" + num(b).toFixed(dp) + "B";
const usd = (v, dp) => lang() === "pl" ? dec(v, dp) + " $" : "$" + num(v).toFixed(dp);
/* Millions in, "$29.6B" out. */
const billions = (millions, dp) => bn(num(millions) / 1000, dp === undefined ? 1 : dp);

/* For words this page needs once: the English and the Polish side by side. */
const two = (en, pl) => (lang() === "pl" ? pl : en);
const list = (v) => (Array.isArray(v) ? v.filter(x => x !== null && x !== undefined) : []);
/* "3 pillars", "5 filarów" */
const plural = (n, en, pl) => n + " " + (lang() === "pl"
  ? pl[n === 1 ? 0 : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 1 : 2] : en + (n === 1 ? "" : "s"));
/* Millions in; "$16.7B", or "$320M" when the largest of the series would round to nothing in billions. */
function dollars(v, peak, dp) {
  if (!v) return usd(0, 0);
  if (Math.abs(peak === undefined ? v : peak) >= 1000) return billions(v, dp);
  const s = dec(v, Math.abs(v) < 100 ? 1 : 0);
  return lang() === "pl" ? s + " mln $" : "$" + s + "M";
}
function niceMax(v) {
  if (!(v > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  // Every step divides by four cleanly, so the gridlines land on round numbers.
  for (const m of [1, 1.2, 1.6, 2, 2.4, 3.2, 4, 4.8, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
/* Writes only what changed, so a price fetch does not cut an animation or a selection short. */
function setHtml(el, html) { if (el && el._html !== html) { el._html = html; el.innerHTML = html; } }
const toView = (el, block) => el.scrollIntoView({ behavior: CO.still() ? "auto" : "smooth", block: block || "start" });
const researchOf = (ticker) => (typeof researched === "function" ? researched(ticker) : null);

TABS.push("company");
$("tab-company").addEventListener("click", () => showTab("company"));
window.addEventListener("tabshown", (e) => { if (e.detail === "company") repaintLive(); });

async function openCompany(ticker, from, fromHistory) {
  COMPANY = ticker;
  COMPANY_FROM = from || "overview";
  COMPANY_TAB = "overview";
  PROFILE = undefined;
  TRANSCRIPT = { overview: null, doc: null, query: "", busy: false, error: "" };
  CO_NEWS = null; CO_OPEN = null; CO_FAILED = false;
  STAGE.on = ""; STAGE.chart = null;
  FIN.filter = "all"; FIN.focus = null;
  closePop();
  CO.restart();
  $("tab-company").hidden = false;
  $("tab-company-ticker").textContent = ticker;
  renderCompany();
  showTab("company", fromHistory);
  window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" });
  loadFinancials(ticker);                                                  // financials.js
  api("/api/news?limit=1&ticker=" + encodeURIComponent(ticker)).then(d => { if (COMPANY === ticker) { CO_NEWS = d.counts || null; paintTiles(); } }).catch(() => {});
  const [company, overview] = await Promise.all([
    api("/api/company?ticker=" + encodeURIComponent(ticker)).catch(() => ({ failed: true })),
    fetchOverview(ticker),
  ]);
  if (COMPANY !== ticker) return;               // another company was opened meanwhile
  CO_FAILED = !!company.failed;
  PROFILE = tidyProfile(company.profile);
  TRANSCRIPT.overview = overview;
  paintProfile();
  renderTranscript();
  // A saved transcript opens by itself — reading the cache costs nothing.
  if (overview && overview.cached.length) loadTranscript(overview.cached[0], false);
}

/* A source with neither kind nor trust would be filed under "Analysts and press"
   (report.js). An accession number, a form or a call says whose document it is. */
function docKind(s) {
  if (s.kind || s.trust || s.path) return s;
  const text = [s.doc, s.id].join(" ");
  if (/\b\d{10}-\d\d-\d{6}\b/.test(text) || /^(10-[KQ]|8-K|20-F|40-F|6-K|DEF 14A|S-[1348])\b/i.test(String(s.doc || "")) || /^https?:\/\/(www\.|data\.)?sec\.gov\//i.test(String(s.url || "")))
    return Object.assign({}, s, { kind: "filing" });
  return /earnings call|management remarks|investor (day|presentation)|konferencja wynikowa/i.test(text) ? Object.assign({}, s, { kind: "company" }) : s;
}
function tidyProfile(p) {
  return p && typeof p === "object" ? Object.assign({}, p, Array.isArray(p.sources) ? { sources: list(p.sources).map(docKind) } : {}) : null;
}

/* Called by app.js after every render: the demo banner, and the live figures of
   the open company. Prices move; nothing opened, typed or scrolled does. */
function afterRender() {
  $("demo-banner").hidden = !(SERVER && SERVER.demo);
  repaintLive();
}
function repaintLive() {
  if (!COMPANY || !$("co-position") || $("panel-company").hidden) return;
  const state = computed();
  paintHead(state);
  setHtml($("co-position"), positionTiles(state));
  paintRail();
  if (STAGE.on === "price") {
    if (STAGE.chart) STAGE.chart.sync();
    $("co-big").textContent = figure("price").value;
  }
}

/* ------------------------------------------------------------------ page */
function renderCompany() {
  $("panel-company").innerHTML =
    '<section class="card co-head" id="co-head"></section><div class="kpi-row co-kpis" id="co-position"></div><div class="kpi-row co-kpis" id="co-kpis" hidden></div>' +
    '<div class="co-tabs" id="co-tabs" role="tablist"></div>' +
    '<section class="card co-stage" id="co-stage"><div class="co-rail"><div id="co-rail"></div><div id="co-sec-note"></div></div>' +
      '<div class="co-view"><div class="co-view-top"><div><h3 class="card-title" id="co-view-title"></h3><div class="hint" id="co-view-sub"></div></div>' +
        '<b class="co-big num" id="co-big"></b><span id="co-view-ctl"></span></div><div class="co-plot" id="co-plot"></div><div class="co-view-foot" id="co-view-foot"></div></div></section>' +
    '<div class="co-deck" id="co-deck"><div class="co-tiles" id="co-tiles"></div><div id="co-slot"></div></div><p class="co-disclaimer" id="co-foot"></p>';
  const state = computed();
  paintHead(state);
  setHtml($("co-position"), positionTiles(state));
  paintTabs(); paintTiles();
  showFigure("price");                                                      // paints the rail too
  CO.enter($("panel-company").querySelectorAll(".co-head, #co-position > *, .co-fig"), { gap: 35, y: 10, duration: 550 });
}

/* The profile has arrived: fill in what rests on it, leave the rest as it is. */
function paintProfile() {
  const state = computed(), parts = () => [...document.querySelectorAll("#co-rail [data-f], #co-tiles [data-id]")], idOf = b => b.dataset.f || b.dataset.id;
  const had = new Set(parts().map(idOf));
  paintHead(state);
  setHtml($("co-position"), positionTiles(state));
  paintTabs(); paintRail(); paintTiles(); paintFoot();
  $("co-kpis").innerHTML = PROFILE ? profileKpis(PROFILE) : "";
  $("co-kpis").hidden = !$("co-kpis").children.length;
  CO.enter([...$("co-kpis").children, ...parts().filter(b => !had.has(idOf(b)))], { gap: 25, y: 8, duration: 450 });
}

/* The filed numbers arrived, or were refreshed. */
function figuresArrived(ticker) {
  if (COMPANY !== ticker || !$("co-rail")) return;
  paintRail(); paintTiles(); paintFoot(); paintSince();
  if (STAGE.on.startsWith("f_")) {
    const spec = STAGE.chart && filedSpec();
    if (spec) { STAGE.chart.set(spec); viewTexts(spec); }
    else if (!STAGE.chart) showFigure(figures().some(f => f.id === STAGE.on) ? STAGE.on : firstFiled());
  }
  if (CO_OPEN === "filed") {
    if (!finBlock(finData(ticker))) return openTile(null);
    const scroller = () => document.querySelector("#co-pane .fin-src-scroll"), top = scroller() ? scroller().scrollTop : 0;
    fillPane();
    if (scroller()) scroller().scrollTop = top;
  }
}

/* The names of the tabs a company can be opened from (index.html), for the way back. */
const CO_BACK = { overview: "Overview", rebalance: "Rebalance", holdings: "Holdings", tx: "Trades", performance: "Performance",
                  watch: "Watchlist", events: "Events", chain: "Supply chain", cal: "Calendar" };

function paintHead(state) {
  const row = state.rows.find(r => r.t === COMPANY), w = researchOf(COMPANY), p = PROFILE;
  const name = (p && p.name) || (row ? row.name : w ? w.name : COMPANY), status = p && p.status;
  setHtml($("co-head"), '<div class="co-head-top">' +
      '<span class="co-avatar lg" style="background:' + (row ? esc(row.col) : "var(--blue)") + '">' + esc(COMPANY.slice(0, 2)) + "</span>" +
      '<div class="co-name"><div class="pf-title">' + esc(name) + '</div><div class="pf-sub"><span class="tkr">' + esc(COMPANY) + "</span>" +
        (p === undefined ? "" : !p ? " · " + noProfileWords() : p.as_of ? " · " + say("company profile as of") + " " + esc(p.as_of) : "") + "</div></div>" +
      (status && (status.value || status.label) ? statusBadge(status.value, status.label) : "") +
      '<span class="co-head-actions">' + (w ? analysisLink(COMPANY) : "") +
        '<button class="btn" type="button" id="co-back">← ' + (CO_BACK[COMPANY_FROM] || CO_BACK.overview) + "</button></span></div>" +
    (p && p.headline ? '<p class="co-headline">' + esc(p.headline) + "</p>" : ""));
}

/* The addresses of one company: Overview and Financials always, the others when
   the profile has something to put there (shell.js asks this too). */
function companyTabs() {
  const p = PROFILE, tabs = [["overview", "Overview"], ["financials", "Financials"]];
  if (hasOutlook(p)) tabs.push(["outlook", "Outlook"]);
  if (p && p.report && list(p.report.sections).length) tabs.push(["report", "Report"]);
  if (p && list(p.sources).length) tabs.push(["sources", "Sources"]);
  return tabs;
}
function paintTabs() {
  const bar = $("co-tabs");
  setHtml(bar, companyTabs().map(([id, label]) => '<button type="button" role="tab" class="co-tab" data-tab="' + id + '">' + esc(say(label)) + "</button>").join(""));
  bar.querySelectorAll(".co-tab").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === COMPANY_TAB)));
}

/* A tab puts the page into a state: the price or a filed figure on the chart, or its tile open. */
const onTile = (tab) => tab === "outlook" || tab === "report" || tab === "sources";
const firstFiled = () => (figures().find(f => f.id.startsWith("f_")) || { id: "f_revenue" }).id;
function setCompanyTab(name, fromHistory) {
  if (name === COMPANY_TAB) return;
  COMPANY_TAB = name;
  if (!fromHistory) navPush("company");
  closePop();
  if (onTile(name)) openTile(name);
  else {
    if (onTile(CO_OPEN)) openTile(null);
    const filed = STAGE.on.startsWith("f_");
    if (name === "financials" && !filed) showFigure(firstFiled());
    if (name === "overview" && filed) showFigure("price");
  }
  paintTabs();
  if (onTile(name)) toView($("co-deck"));
}
/* And the other way round: pressing a figure or a tile may change what the address should say. */
function syncTab() {
  const tab = onTile(CO_OPEN) ? CO_OPEN : STAGE.on.startsWith("f_") ? "financials" : "overview";
  if (tab === COMPANY_TAB) return;
  COMPANY_TAB = tab;
  navPush("company");
  paintTabs();
}

$("panel-company").addEventListener("click", (e) => {
  const at = (s) => e.target.closest(s), tab = at("[data-tab]"), fig = at("[data-f]"), go = at("[data-go]"), tileBtn = at("[data-k]"), mode = at("[data-mode]");
  if (at("#co-back")) return showTab(COMPANY_FROM);
  if (at("#fin-refresh")) return refreshFinancials(COMPANY);
  if (tab) {
    const name = tab.dataset.tab;
    if (name !== COMPANY_TAB) setCompanyTab(name); else if (onTile(name)) toView($("co-deck"));
    if (name === "overview") { if (CO_OPEN) openTile(null); if (STAGE.on !== "price") showFigure("price"); }
    return;
  }
  if (fig) {
    showFigure(fig.dataset.f === STAGE.on ? "price" : fig.dataset.f);
    syncTab();
    if ($("co-plot").getBoundingClientRect().top > innerHeight * .8) toView($("co-view-title"));      // on a phone the chart is below the figures
    return;
  }
  if (go) {
    const id = go.dataset.go;
    if (id[0] !== "@") { if (STAGE.on !== id) showFigure(id, go.querySelector(".kpi-value")); syncTab(); return toView($("co-stage"), "nearest"); }
    if (CO_OPEN !== id.slice(1)) openTile(id.slice(1));
    syncTab();
    return toView($("co-deck"));
  }
  if (at(".co-close")) return closeTile();
  if (tileBtn) {
    if (tileBtn.dataset.k === CO_OPEN) return closeTile();
    openTile(tileBtn.dataset.k);
    syncTab();
    const top = $("co-pane").getBoundingClientRect().top;                  // on a phone the tiles fill the screen
    if (top > innerHeight * .6 || top < 60) toView($("co-pane"));
    return;
  }
  if (mode && mode.dataset.mode !== finMode(finData(COMPANY))) {
    FIN.mode = mode.dataset.mode; FIN.focus = null;
    const spec = filedSpec();
    STAGE.chart.set(spec); viewTexts(spec);
    if (CO_OPEN === "filed") fillPane();
    const again = $("co-view-ctl").querySelector('[data-mode="' + FIN.mode + '"]');
    if (again) again.focus({ preventScroll: true });
  }
});
$("panel-company").addEventListener("keydown", (e) => {
  if (e.key === "Escape" && CO_OPEN && e.target.closest("#co-deck") && !e.target.matches("input, select") && !document.querySelector(".rp-pop")) closeTile();
});

/* Price, weight against target, profit — and the thesis status, which is the
   profile's verdict on the same position. */
function positionTiles(state) {
  const r = state.rows.find(x => x.t === COMPANY), w = researchOf(COMPANY), has = (v) => v !== null && v !== undefined;
  const from = (q) => [q.source, stampText(q)].filter(Boolean).join(" · ");
  let tiles;
  if (!r) {
    // A researched company carries its own price (watchlist.js); one that is
    // neither held nor researched has nothing to show but that fact.
    const priced = w && has(w.price);
    tiles = (w ? tile("Last price", priced ? money(w.price) : "no quote", priced ? from(w) : "fetch prices to value it") : "") +
      tile("Position", "not held", !w ? "this company is not in the active portfolio"
        : w.hidden ? "researched, set aside — hidden from the watchlist" : "researched — on your watchlist");
  } else {
    const target = r.parked || !has(r.target) ? say("no target") : r.target.toFixed(2) + "%";
    const drift = r.parked ? two("a parked bond, outside the target weights", "obligacja odłożona, poza wagami docelowymi")
      : !has(r.d) ? say("no drift to show")
      : say("drift") + " " + pct(r.d, 2).replace("%", " pp") + " · " + say(r.d > 0 ? "over target" : r.d < 0 ? "under target" : "on target");
    tiles = tile(say("Last price"), r.priced ? money(r.price) : say("no quote"), r.priced ? from(r) : say("fetch prices to value it")) +
      tile(say("Weight / target"), (has(r.w) ? r.w.toFixed(2) + "%" : "—") + " / " + target, drift) +
      tile(say("Unrealised profit"), r.pl === null ? "—" : money(r.pl, true),
           r.pl === null ? say("no quote") : r.basis ? pct(r.pl / r.basis * 100, 2) + " " + say("vs your average price") : "", r.pl === null ? "" : r.pl >= 0 ? "up" : "down");
  }
  return tiles + statusTile();
}

function statusTile() {
  if (PROFILE === undefined) return tile("Thesis status", "…", "loading the company profile");
  const s = PROFILE && PROFILE.status;
  if (!s || !(s.label || s.value)) return tile(say("Thesis status"), "—", PROFILE ? "the profile gives no status" : noProfileWords(), "", PROFILE ? "@thesis" : "");
  // A review date may be in words ("early February 2027"); only a real date can be overdue.
  const late = /^\d{4}-\d\d-\d\d$/.test(s.next_review || "") ? Math.floor((Date.now() - new Date(s.next_review + "T00:00:00")) / 864e5) : 0;
  const sub = [s.reviewed ? say("reviewed") + " " + s.reviewed : "", s.next_review ? say("next review") + " " + s.next_review +
    (late > 0 ? ", " + plural(late, "day", ["dzień", "dni", "dni"]) + two(" ago", " temu") : "") : ""].filter(Boolean).join(" · ");
  return tile(say("Thesis status"), s.label || s.value, sub, "kpi-status " + (STATUS_CLASS[s.value] || ""), "@thesis");
}

/* Every argument is escaped here, so callers pass plain text. `go` makes the tile a
   button: a figure to put on the chart, or "@name" of a tile to open. */
function tile(label, value, sub, cls, go) {
  const tag = go ? "button" : "div";
  return "<" + tag + (go ? ' type="button" data-go="' + esc(go) + '"' : "") + ' class="card kpi' + (cls ? " " + esc(cls) : "") + '"><span class="kpi-label">' + esc(label) + "</span>" +
    '<span class="kpi-value num">' + esc(value) + '</span><span class="kpi-sub">' + esc(sub || "") + "</span></" + tag + ">";
}

const STATUS_CLASS = { confirmed: "ok", weakened: "warn", decide: "bad", broken: "bad" };
function statusBadge(value, label) {
  return '<span class="status-badge ' + (STATUS_CLASS[value] || "") + '">' + esc(label || value) + "</span>";
}

/* The profile's own key figures. {"from": "scorecard"} marks where the scorecard
   goes; without one, a profile that has a scorecard gets it at the end. A figure
   that is also on the rail, to the digit, opens the same history. */
function profileKpis(p) {
  const all = list(p.kpis), rail = figures().filter(f => f.id !== "price" && !f.id.startsWith("f_"));
  const score = () => { const s = p.scorecard && scoreLine(p.scorecard); return s ? tile(say("Scorecard"), s[0], s[1], "", "@scorecard") : ""; };
  return all.map(k => {
    if (k.from === "scorecard") return score();
    const same = rail.find(f => f.value === k.value);
    return tile(k.label, k.value, k.sub, "", same ? same.id : "");
  }).join("") + (all.some(k => k.from === "scorecard") ? "" : score());
}

function paintFoot() {
  const p = PROFILE;
  if (!p) return;
  const docs = list(p.sources);
  setHtml($("co-foot"), [p.disclaimer, p.fiscal_note].filter(Boolean).map(esc).join(" ") + " " + (docs.length > 8 ? "" :     // a long list stands under Sources
    docs.map(s => esc(s.doc) + " (" + [s.id, s.date].filter(Boolean).map(linkAccn).join(", ") + ")").join(" · ")));
}

/* ------------------------------------------------- figures and the chart */

/* The five charts a profile may carry. */
const CHART_KEYS = ["quarterly_revenue", "segments", "operating_margin", "annual_revenue", "debt_maturity"];
const chartOf = (p, key) => { const c = p && p.charts && p.charts[key]; return c && list(c.points).length ? c : null; };

/* The rail: the price, what the profile charts, what was filed with the SEC. */
function figures() {
  const q = computed().rows.find(r => r.t === COMPANY) || researchOf(COMPANY) || {};
  const bars = (PRICE_CACHE.get(COMPANY) || {}).bars || [], close = bars[bars.length - 1], quoted = q.price !== null && q.price !== undefined;
  const out = [{ id: "price", name: two("Price", "Kurs"), value: quoted ? money(q.price) : close ? money(close[1]) : say("no quote"),
                 sub: quoted ? [q.source, stampText(q)].filter(Boolean).join(" · ") : close ? "close " + close[0] : "" }];
  const add = (id, en, pl, value, sub) => out.push({ id, name: two(en, pl), value, sub: String(sub || "") });
  for (const key of CHART_KEYS) {
    const c = chartOf(PROFILE, key);
    if (!c) continue;
    const pts = list(c.points), last = pts[pts.length - 1];
    if (key === "quarterly_revenue") { const x = pts.filter(p => p.guidance !== true).pop() || last; add(key, "Quarterly revenue", "Przychód kwartalny", dollars(num(x.rev)), x.q); }
    else if (key === "segments") {
      const v = list(last.values).map(num), top = v.indexOf(Math.max(...v));
      if (v.length) add(key, "Largest segment", "Największy segment", dollars(v[top]), list(c.series)[top] || last.period);
    } else if (key === "operating_margin") add(key, "Operating margin", "Marża operacyjna", dec(last.value, 1) + "%", last.period);
    else if (key === "annual_revenue") add(key, "Annual revenue", "Przychód roczny", bn(last.value, 1), last.year + (last.forecast === true ? " " + forecastWord(c) : ""));
    else add(key, "Debt coming due", "Dług do spłaty", dollars(num(pts[0].value), c.unit === "M" ? 0 : undefined), pts[0].year);
  }
  return out.concat(finFigures(finData(COMPANY)));                          // financials.js
}
const figure = (id) => figures().find(f => f.id === id) || { id, value: "", name: "" };
const forecastWord = (c) => String(c.forecast_label || say("Consensus").toLowerCase());

function paintRail() {
  const box = $("co-rail"), figs = figures(), filed = figs.filter(f => f.id.startsWith("f_")), own = figs.filter(f => f.id !== "price" && !filed.includes(f));
  const focus = box.contains(document.activeElement) ? document.activeElement.dataset.f : null;
  const grid = (of, cls) => '<div class="co-figs' + (cls || "") + '">' + of.map(f => '<button type="button" class="co-fig" data-f="' + f.id + '"><span></span><b class="num"></b><small></small></button>').join("") + "</div>";
  setHtml(box, grid(figs.slice(0, 1), " one") + (own.length ? '<h4 class="co-h4">' + two("From the profile", "Z profilu") + "</h4>" + grid(own) : "") +
    '<h4 class="co-h4">' + two("Filed with the SEC", "Złożone w SEC") + "</h4>" + (filed.length ? grid(filed) : ""));
  for (const f of figs) {
    const b = box.querySelector('[data-f="' + f.id + '"]');
    [f.name, f.value, f.sub].forEach((text, i) => { if (b.children[i].textContent !== String(text)) b.children[i].textContent = text; });
    b.setAttribute("aria-pressed", String(f.id === STAGE.on));
  }
  if (focus && !box.contains(document.activeElement)) { const b = box.querySelector('[data-f="' + focus + '"]'); if (b) b.focus({ preventScroll: true }); }
  setHtml($("co-sec-note"), finRailNote(COMPANY));
}

/* Puts one figure on the chart. The chart before it, when there was one, bends into
   the new one, and the figure travels from where it was pressed to the head. */
function showFigure(id, pressed) {
  const was = STAGE.chart ? STAGE.chart.shape() : null, ticker = COMPANY, box = document.createElement("div");
  CO.tip("");
  box.className = "co-plot"; box.id = "co-plot";
  $("co-plot").replaceWith(box);
  STAGE.on = id; STAGE.chart = null;
  let spec = null, message = "";
  if (id === "price") {
    message = noPrices(ticker);                                             // price.js
    if (!message) STAGE.chart = coPrice(box, ticker);
    else if (!PRICE_CACHE.has(ticker)) loadPrices(ticker).then(() => { if (box.isConnected && COMPANY === ticker) showFigure("price"); });
  } else if (id.startsWith("f_")) {
    const data = finData(ticker);
    spec = filedSpec();
    if (spec) STAGE.chart = coPlot(box, spec);
    else message = !data ? "Loading filed numbers from the SEC…" : data.available ? "The SEC file has no such figures for this company." : data.message || "No SEC filings to show.";
  } else STAGE.chart = coChart(box, PROFILE, id);
  if (message) box.innerHTML = '<p class="co-plot-msg">' + esc(message) + "</p>";
  paintRail();
  viewTexts(spec);
  if (!STAGE.chart) return;
  if (!was) return STAGE.chart.grow();
  STAGE.chart.morph(was);
  const from = pressed || $("co-rail").querySelector('[data-f="' + id + '"] b'), big = $("co-big");
  if (!from) return;
  const a = from.getBoundingClientRect(), b = big.getBoundingClientRect(), size = (el) => parseFloat(getComputedStyle(el).fontSize);
  CO.play(big, [{ transformOrigin: "0 0", transform: `translate(${a.left - b.left}px,${a.top - b.top}px) scale(${size(from) / size(big)})` }, { transformOrigin: "0 0", transform: "none" }], { duration: 700, easing: CO.EASE.inout });
}

/* The filed history on the chart, in quarters or years. A bar opens the filings behind it. */
function filedSpec() {
  const block = finBlock(finData(COMPANY)), card = STAGE.on.slice(2);
  if (!block || !(card === "margins" ? ["gross_margin", "operating_margin"] : [card]).some(m => block.series[m].some(Boolean))) return null;
  return finPlotSpec(card, block, (i) => {
    FIN.filter = finKey(card); FIN.focus = block.periods[i].end;
    if (CO_OPEN === "filed") fillPane(); else openTile("filed");
    syncTab();
    toView($("fin-src-body"));
  });
}

/* The words around the chart. */
function viewTexts(spec) {
  const id = STAGE.on, fig = figure(id), c = chartOf(PROFILE, id), data = finData(COMPANY), filed = id.startsWith("f_"), yearly = filed && spec && finMode(data) === "yearly";
  $("co-view-title").textContent = id === "price" ? fig.name : filed ? (spec ? spec.title : "Financials") : c.title || fig.name;
  $("co-view-sub").textContent = id === "price" ? ($("co-plot").querySelector(".ov-k-paid") ? "The line is the daily close, the shading is above or below your average" : "") : filed ? (spec ? spec.sub : "") : c.subtitle || "";
  $("co-big").textContent = yearly ? finFigures(data, "yearly").filter(f => f.id === id).map(f => f.value + " in " + f.sub)[0] || "" : fig.value;
  setHtml($("co-view-ctl"), spec && finHas(data, "quarterly") && finHas(data, "yearly") ? '<span class="viz-seg" role="group" aria-label="Period">' +
    ["quarterly", "yearly"].map(k => '<button type="button" data-mode="' + k + '" aria-pressed="' + (k === finMode(data)) + '">' + finCap(k) + "</button>").join("") + "</span>" : "");
  setHtml($("co-view-foot"), spec ? keyHtml(spec.key) + '<p class="hint">' + spec.chips.map(finChip).join(" ") + " Press a period to see the filings behind it.</p>"
    : c ? chartKey(PROFILE, id) + (c.note ? '<p class="co-note">' + esc(c.note) + "</p>" : "") + sourceLine(c.source) : "");
}

/* A profile's chart as coPlot draws it. Values are in millions except annual_revenue,
   which is in billions, and the two in per cent. "trend" is the glance's growth chart. */
function chartSpec(p, key, h) {
  const c = key === "trend" ? p.glance.trend : chartOf(p, key), pts = list(c.points), vals = pts.map(x => num(x.value));
  const tip = (name, ...lines) => "<b>" + esc(name) + "</b>" + lines.filter(Boolean).map(l => "<br>" + esc(l)).join("");
  const one = (v) => dec(v, 1) + "%", has = (k) => pts.some(x => x[k] === true), ranged = (x) => numOrNull(x.low) !== null && numOrNull(x.high) !== null;
  const make = (rows, more) => Object.assign({ title: c.title || "", h, items: rows }, more);
  switch (key) {
    case "quarterly_revenue": {
      const peak = Math.max(...pts.map(x => num(x.rev))), big = peak >= 1000, gm = pts.map(x => numOrNull(x.gm));
      return make(pts.map(x => {
        const [q, year] = String(x.q || "").split(" ");
        return { name: q, name2: year || "", v: num(x.rev), label: dec(num(x.rev) / (big ? 1000 : 1), big ? 1 : 0), tone: x.guidance === true ? "guide" : x.computed === true ? "calc" : "", group: x.q,
          tip: tip(x.q, say("revenue") + " " + dollars(num(x.rev), peak), numOrNull(x.gm) !== null && say("gross margin") + " " + one(x.gm),
            x.guidance === true ? say("company guidance") : x.computed === true ? say("computed: year minus three quarters") : "") };
      }), { axis: v => dollars(v, peak, peak < 4000 ? 1 : 0), band: { name: say("gross margin"), vals: gm, fmt: one },
            key: [["bar", say("revenue")], has("computed") && ["calc", say("computed Q4")], has("guidance") && ["guide", say("guidance")],
                  gm.some(v => v !== null) && ["line", two("gross margin, own scale on top", "marża brutto, własna skala u góry")]] });
    }
    case "annual_revenue": {
      const top = Math.max(...vals);
      return make(pts.map(x => ({ name: String(x.year || ""), v: num(x.value), lo: ranged(x) ? num(x.low) : null, hi: ranged(x) ? num(x.high) : null, label: dec(x.value, top < 10 ? 1 : 0), tone: x.forecast === true ? "guide" : "", group: x.year,
        tip: tip(x.year, bn(x.value, 2) + (x.forecast === true ? " (" + forecastWord(c) + ")" : ""), ranged(x) && say("range") + " " + bn(x.low, 1) + "–" + bn(x.high, 1)) })),
        { axis: v => (v ? bn(v, top < 4 ? 1 : 0) : dollars(0)), key: [["bar", say("reported")], has("forecast") && ["guide", forecastWord(c)], pts.some(ranged) && ["wh", say("low–high forecast")]] });
    }
    case "operating_margin":
      return make(pts.map((x, i) => ({ name: String(x.period || ""), v: num(x.value), label: one(x.value), group: x.period, tip: tip(x.period, one(x.value)),
        tone: c.mark_dip !== false && num(x.value) === Math.min(...vals) ? "amber" : i === pts.length - 1 ? "teal" : "" })));
    case "trend": {
      const text = (v) => (num(v) >= 0 ? "+" : "") + dec(v, 0) + "%";
      return make(pts.map(x => ({ name: String(x.q || ""), v: num(x.value), label: text(x.value), tone: x.forecast === true ? "guide" : "", group: x.q, tip: tip(x.q, text(x.value)) })),
        { title: c.title || say("Revenue growth"), key: [["bar", say("reported")], has("forecast") && ["guide", say("guidance")]] });
    }
    default: {
      const peak = c.unit === "M" ? 0 : Math.max(...vals), text = (x) => dollars(num(x.value), peak);
      return make(pts.map(x => ({ name: String(x.year || ""), v: num(x.value), label: text(x), tone: "purple", group: x.year, tip: tip(x.year, text(x)) })));
    }
  }
}
const coChart = (box, p, key, h) => (key === "segments" ? coSegments(box, chartOf(p, key)) : coPlot(box, chartSpec(p, key, h)));
const chartKey = (p, key) => keyHtml(key === "segments" ? list(chartOf(p, key).series).map((name, i) => ["s" + i % 5, name]) : chartSpec(p, key).key);
function keyHtml(key) {
  const on = (key || []).filter(Boolean);
  return on.length ? '<div class="cx-key">' + on.map(([k, l]) => '<span><i class="k-' + k + '"></i>' + esc(l) + "</span>").join("") + "</div>" : "";
}

/* A chart inside running text, for the report (a block {type: "chart", ref}). `over`
   replaces the card's wording (title, subtitle, note, source) and nothing else: a
   report that cites other sources than the chart's own note says so in its own words,
   while the bars stay the chart's. wireCharts() draws it once it is on the page. */
function chartHtml(p, key, over) {
  if (!chartOf(p, key)) return "";
  const c = Object.assign({}, chartOf(p, key), over || {});
  return '<section class="co-chart"><div class="cx-h"><h4 class="card-title">' + esc(c.title) + '</h4><span class="hint">' + esc(c.subtitle || "") + "</span></div>" +
    '<div data-chart="' + key + '"></div>' + chartKey(p, key) + (c.note ? '<p class="co-note">' + esc(c.note) + "</p>" : "") + sourceLine(c.source) + "</section>";
}
function wireCharts(root) {
  root.querySelectorAll("[data-chart]").forEach(el => {
    const chart = coChart(el, PROFILE, el.dataset.chart, el.dataset.chart === "trend" ? 200 : 290);
    CO.onView(el, chart.grow);
  });
}

/* Accession numbers the app has a filing for become links to it. */
function filingUrls() {
  const data = finData(COMPANY);
  if (!data) return new Map();
  if (!FIN.urls || FIN.urls.data !== data) FIN.urls = { data, map: new Map(finPoints(data).flatMap(x => x.p.src).filter(s => finSafeUrl(s.url)).map(s => [s.accn, s.url])) };
  return FIN.urls.map;
}
function linkAccn(text) {
  const urls = filingUrls();
  return esc(text).replace(/\d{10}-\d\d-\d{6}/g, (id) => (urls.has(id) ? '<a href="' + esc(urls.get(id)) + '" target="_blank" rel="noopener noreferrer">' + id + "</a>" : id));
}
/* A short source stands under its chart; a long one folds. */
function sourceLine(text) {
  if (!text) return "";
  return String(text).length < 140 ? '<p class="co-source">' + say("Source") + ": " + linkAccn(text) + "</p>"
    : '<details class="co-source"><summary>' + say("Source") + "</summary><p>" + linkAccn(text) + "</p></details>";
}

/* ----------------------------------------------------------------- tiles */

/* Every block of text on the page: {id, title, answer (a word or a count), peek
   (a line or two of what is inside), sub (under the title when open), html(), after()}.
   Only what this company has. */
function coTiles() {
  const p = PROFILE, out = [], names = (v) => list(v).map(x => x.title || x.name || x.question || x.label || x.doc).filter(Boolean).join(" · ");
  const add = (id, title, answer, peek, sub, html, after) => out.push({ id, title, answer: answer || "", peek: peek || "", sub: sub || "", html, after });
  if (p) {
    const g = p.glance, t = p.thesis || {}, st = p.status || {}, breaks = list(p.invalidation), met = breaks.filter(b => b.triggered === true).length;
    if (g) add("glance", say("Situation at a glance"), g.quarter && g.quarter.period, g.verdict || g.business, g.as_of ? say("as of") + " " + g.as_of : "", () => glanceBody(p));
    add("thesis", say("Thesis"), breaks.length ? two(met + " of " + breaks.length + " triggered", "spełnione " + met + " z " + breaks.length) : list(t.pillars).length ? plural(list(t.pillars).length, "pillar", ["filar", "filary", "filarów"]) : "",
      names(t.pillars) || t.summary, say("why hold it") + (st.reviewed ? " · " + say("reviewed") + " " + st.reviewed : ""), () => thesisHtml(p), wireThesis);
    if (list(p.risks).length) add("risks", say("Risks"), plural(list(p.risks).length, "risk", ["ryzyko", "ryzyka", "ryzyk"]), names(p.risks), say("what could make this wrong"),
      () => '<div class="risks">' + list(p.risks).map(riskCard).join("") + "</div>");
    if (list(p.disputes).length) add("disputes", two("Open disputes", "Otwarte spory"), plural(list(p.disputes).length, "question", ["pytanie", "pytania", "pytań"]), names(p.disputes),
      two("two readings of the same facts", "dwa odczyty tych samych faktów"), () => disputes(list(p.disputes)));
    const score = p.scorecard && scoreLine(p.scorecard);
    if (score) add("scorecard", say("Scorecard"), score[0], score[1], p.scorecard.method, () => scorecard(p.scorecard), growLayers);
    if (hasOutlook(p)) { const parts = outlookParts(p); add("outlook", say("Outlook"), g && g.next && g.next.date, parts.map(x => x.title).join(" · "), "", () => parts.map(x => x.html).join(""), wireAssumption); }
    const b = p.business, m = p.management, f = p.financials, years = p.track_record && list(p.track_record.columns);
    if (b) add("business", say("Business"), list(b.segments).length ? plural(list(b.segments).length, "segment", ["segment", "segmenty", "segmentów"]) : "", b.one_liner || names(b.segments), say("what it does and sells today"), () => businessBody(b));
    if (m) add("management", say("Management"), m.ceo && m.ceo.name, m.assessment || names(m.items), say("who runs it and whether they deliver"), () => managementBody(m));
    if (list(p.shareholders).length || list(p.backlog).length) add("holders", say("Shareholders and backlog"), "", names(list(p.shareholders).concat(list(p.backlog))), say("capital returns, dilution, order book"), () => shareholdersBody(p));
    if (years) add("track", p.track_record.title || say("Track record"), years.length ? years[0] + "–" + years[years.length - 1] : "", names(p.track_record.rows), say("does it hold up over the years"), () => dataTable(p.track_record));
    if (f) add("cash", say("Balance sheet and cash"), (list(f.kpis)[0] || {}).value, names(list(f.kpis).concat(list(f.notes))), say("cash, debt, dilution"), () => financialsBody(f));
    const signals = list(p.signals).filter(s => s.kind !== "roadmap");
    if (signals.length) add("signals", say("Signals"), plural(signals.length, "signal", ["sygnał", "sygnały", "sygnałów"]), names(signals), say("competition and what the market may misread"), () => signalCards(signals));
    const c = p.call, q = c && list(c.quotes)[0];
    if (c) add("call", say("Earnings call"), c.quarter, q ? "“" + q.text + "”" : list(c.takeaways)[0], [c.quarter, c.date ? say("held") + " " + c.date : "", say("what was said, in short")].filter(Boolean).join(" · "), () => callBody(c));
    if (p.report && list(p.report.sections).length) add("report", say("Report"), readingMinutes(p.report) + " " + say("min read"), names(p.report.sections), "", () => renderReport(p));
  }
  const saved = TRANSCRIPT && TRANSCRIPT.overview ? TRANSCRIPT.overview.cached : [], data = finData(COMPANY), block = finBlock(data);
  add("news", "News", CO_NEWS ? CO_NEWS.important + " important" : "", CO_NEWS && CO_NEWS.pending ? CO_NEWS.pending + (CO_NEWS.pending === 1 ? " headline is" : " headlines are") + " waiting to be sorted" : "Headlines about " + COMPANY, "",
    () => '<div class="co-news" id="co-news"></div>', () => { if (typeof renderNews === "function") renderNews(); });               // news.js
  add("transcript", "Earnings-call transcript", saved.length ? saved.length + " saved" : "on request", "Fetch or open a saved call and search it", "fetched on request from Alpha Vantage · kept only on this computer",
    () => '<div id="co-transcript"></div>', renderTranscript);
  if (block) add("filed", "Filed facts", finSourceRows(block).length + " facts", "What stands behind the figures filed with the SEC", "what stands behind the figures filed with the SEC",
    () => finTile(data), () => drawFinSources(block));
  if (p && list(p.sources).length) add("sources", say("Sources"), plural(list(p.sources).length, "document", ["dokument", "dokumenty", "dokumentów"]), names(p.sources), "", () => {
    const urls = filingUrls();
    return renderSources(Object.assign({}, p, { sources: list(p.sources).map(s => (!s.url && urls.has(s.id) ? Object.assign({}, s, { url: urls.get(s.id) }) : s)) }));
  });
  return out;
}

function paintTiles() {
  const box = $("co-tiles"), focus = box.contains(document.activeElement) ? document.activeElement.dataset.k : null;
  setHtml(box, (PROFILE === null ? '<div class="card co-empty" data-id="none">' + noProfile() + "</div>" : "") +
    coTiles().map(t => '<button type="button" class="card co-tile" data-id="' + t.id + '" data-k="' + t.id + '"><b>' + esc(t.title) + '</b><span class="num">' + esc(t.answer) + "</span><small>" + esc(t.peek) + "</small></button>").join(""));
  markTiles();
  if (focus && !box.contains(document.activeElement)) { const b = box.querySelector('[data-k="' + focus + '"]'); if (b) b.focus({ preventScroll: true }); }
}
function markTiles() {
  $("co-tiles").classList.toggle("row", !!CO_OPEN);
  $("co-tiles").querySelectorAll("[data-k]").forEach(b => b.setAttribute("aria-expanded", String(b.dataset.k === CO_OPEN)));
}

/* Opens one tile across the page (null closes it): the others step aside into small ones above it. */
function openTile(id) {
  closePop();
  const btn = $("co-tiles").querySelector('[data-k="' + id + '"]'), from = btn && btn.getBoundingClientRect();
  CO_OPEN = id;
  CO.flip($("co-tiles"), () => {
    markTiles();
    $("co-slot").innerHTML = id ? '<section class="card co-pane" id="co-pane" data-pane="' + id + '" aria-labelledby="co-pane-title"><button type="button" class="btn co-close">Close</button>' +
      '<div class="cx-h"><h3 class="card-title" id="co-pane-title"></h3><span class="hint" id="co-pane-sub"></span></div><div id="co-pane-body"></div></section>' : "";
    if (id) fillPane();
  });
  if (!from) return;
  // it grows out of its tile by unclipping, so its text is never stretched
  const pane = $("co-pane"), b = pane.getBoundingClientRect(), px = (v, max) => within(v, -2, max - 20) + "px";
  CO.play(pane, [{ clipPath: `inset(${px(from.top - b.top, b.height)} ${px(b.right - from.right, b.width)} ${px(b.bottom - from.bottom, b.height)} ${px(from.left - b.left, b.width)} round 8px)`, opacity: .4 },
    { clipPath: "inset(-2px -2px -2px -2px round 8px)", opacity: 1 }], { duration: 650, easing: CO.EASE.inout });
}
function fillPane() {
  const t = coTiles().find(x => x.id === CO_OPEN), body = $("co-pane-body");
  if (!t) return;
  $("co-pane-title").textContent = t.title;
  $("co-pane-sub").textContent = t.sub;
  body.innerHTML = t.html();
  wireCharts(body);
  if (t.after) t.after(body);
}
function closeTile() {
  const was = CO_OPEN;
  openTile(null);
  syncTab();
  const btn = $("co-tiles").querySelector('[data-k="' + was + '"]');
  if (!btn) return;
  btn.focus({ preventScroll: true });
  const at = btn.getBoundingClientRect();
  if (at.top < 60 || at.bottom > innerHeight) toView(btn, "center");
  CO.play(btn, [{ boxShadow: "0 0 0 2px var(--blue)" }, {}], { duration: 700 });
}

const noProfileWords = () => (CO_FAILED ? "the company profile could not be loaded" : "no company profile");
function noProfile() {
  if (CO_FAILED) return '<div class="card-title">The company profile could not be loaded</div><p class="hint">The app did not answer. Open the company again to retry.</p>';
  return '<div class="card-title">No company profile for ' + esc(COMPANY) + "</div>" +
    '<p class="hint">Profiles are optional. A company gets one when its research folder holds a <code>' + esc(COMPANY) +
    '/profil.json</code>, or a <code>' + esc(COMPANY) + '.json</code> sits in the <code>companies/</code> folder next to the portfolio data — see the demo’s AVGO for the shape. ' +
    (researchOf(COMPANY) ? "Until then the full analysis is one click away, top right. " : "") + "The price, the news, the filed numbers and the transcripts do not need one.</p>";
}

/* ---------------------------------------------------------- the thesis as a scale
   Pillars on the left pan, the conditions that end the thesis on the right one. A
   condition the profile marks as triggered lies there already; pressing any other
   only tries it. Nothing here is saved, and the weights have no sizes, because the
   profile gives none: the tilt counts items, except that a condition said to break
   the thesis tips the scale whatever is on the other side. */
const PILLARS = ["filar", "filary", "filarów"], CONDITIONS = ["warunek", "warunki", "warunków"];
const weightTone = (r) => (r.effect === "broken" ? "red" : "amber");

function thesisHtml(p) {
  const t = p.thesis || {}, st = p.status || {}, pillars = list(t.pillars), breaks = list(p.invalidation), needs = list(t.requires), next = (p.glance && p.glance.next) || {};
  const none = (en, pl) => '<p class="hint wt-none">' + two(en, pl) + "</p>", checkpoint = st.next_checkpoint || [next.date, next.event].filter(Boolean).join(" · ");
  const left = '<h4 class="co-h4">' + two("What holds it: ", "Co ją trzyma: ") + plural(pillars.length, "pillar", PILLARS) + "</h4>" + (pillars.length
    ? "<ol>" + pillars.map((x, i) => '<li><i class="wt teal">' + (i + 1) + "</i><div><b>" + esc(x.title) + "</b><p>" + esc(x.text) + "</p></div></li>").join("") + "</ol>"
    : none("The profile lists no pillars, so this pan is empty.", "Profil nie podaje filarów, więc ta szala jest pusta."));
  const right = '<h4 class="co-h4">' + say("It stops being true if…") + "</h4>" + (breaks.length
    ? '<p class="hint">' + two("Press a weight to try it on the scale. Nothing is saved.", "Naciśnij odważnik, żeby spróbować go na wadze. Nic się nie zapisuje.") + '</p><p class="hint" id="wt-filed"></p><ol>' + breaks.map(breakItem).join("") + "</ol>"
    : none("The profile does not say what would end the thesis.", "Profil nie mówi, co obaliłoby tezę."));
  return (t.summary ? '<p class="co-lede">' + esc(t.summary) + "</p>" : none("The profile gives no summary of the thesis.", "Profil nie podaje streszczenia tezy.")) +
    (!pillars.length && !breaks.length
      ? none("There is nothing to put on the scale: the profile lists no pillars and no conditions that would end the thesis.", "Nie ma czego położyć na wadze: profil nie podaje ani filarów, ani warunków, które obalają tezę.")
      : '<div class="wt-grid' + (Math.max(pillars.length, breaks.length) > 12 ? " small" : "") + '"><div class="wt-left">' + left + '</div><div class="wt-mid"><div class="wt-scene"><svg aria-hidden="true"></svg><div class="wt-pan l" aria-hidden="true">' +
          pillars.map((x, i) => '<i class="wt teal">' + (i + 1) + "</i>").join("") + '</div><div class="wt-pan r"><span>' + two("nothing here yet", "na razie pusto") + '</span></div></div><div class="wt-say" aria-live="polite"></div></div><div class="wt-right">' + right + "</div></div>") +
    '<h4 class="co-h4 wt-h">' + say("What has to stay true") + ' <span class="hint">' + say("the conditions the thesis rests on") + "</span></h4>" +
    (needs.length ? '<div class="wt-needs">' + needs.map(x => "<div><b>" + esc(x.title) + "</b><p>" + esc(x.text) + "</p></div>").join("") + "</div>" : none("The profile does not list any.", "Profil ich nie podaje.")) +
    '<div class="checkpoint"><span>' + say("Next checkpoint") + "</span> " + (checkpoint ? esc(checkpoint) : '<em class="hint">' + two("not set in the profile", "profil go nie podaje") + "</em>") + "</div>";
}

function breakItem(r, i) {
  const tone = weightTone(r);
  return '<li><button type="button" class="wt ' + tone + '" data-w="' + i + '" aria-label="' + two("Condition ", "Warunek ") + (i + 1) + two(" on the scale", " na wadze") + '">' + (i + 1) + '</button><div><span class="wt-cond">' + esc(r.condition) + "</span>" +
    '<span class="hint">' + (r.where ? say("Check") + ": " + esc(r.where) + " · " : "") + (r.effect ? say("thesis") + ' <b class="' + tone + '">' + esc(say(r.effect)) + "</b>" : two("the profile gives no effect", "profil nie podaje skutku")) +
      (r.triggered === true ? ' · <b class="red">' + say("triggered") + "</b>" : "") + "</span>" +
    (r.now ? '<div class="wt-now"><b>' + say("Now") + ":</b> " + esc(r.now) + "</div>" : "") + '<div class="wt-now" data-since="' + i + '"></div></div></li>';
}

/* What was filed with the SEC after the day of the profile, and the figure from it
   under the conditions that name one. */
function paintSince() {
  const line = $("wt-filed"), data = finData(COMPANY), day = PROFILE && (PROFILE.as_of || (PROFILE.status || {}).reviewed);
  if (!line || !data || !data.available || !/^\d{4}-\d\d-\d\d/.test(day || "")) return;
  const filings = finFilingsSince(data, day);
  setHtml(line, filings.length ? two("Filed with the SEC since ", "Złożone w SEC od ") + esc(day) + ": " + filings.map(s => finLink(s, s.form + " " + s.filed)).join(", ") + ". " +
      two("Its figure stands below a condition only when the condition names one.", "Liczba stoi pod warunkiem tylko wtedy, gdy warunek ją wymienia.")
    : two("No new results filed with the SEC since ", "Brak nowych wyników w SEC od ") + esc(day) + ".");
  list(PROFILE.invalidation).forEach((r, i) => {
    const hit = finFiledSince(r.condition, data, day);
    setHtml(document.querySelector('[data-since="' + i + '"]'), hit ? "<b>" + two("Filed since", "Złożone od tego czasu") + ":</b> " + esc(hit.period) + " " + FIN_NAMES[hit.metric].toLowerCase().replace("eps", "EPS") + ' <span class="num">' +
      finTipValue(hit.metric, hit.p.v, finMoneyUnit([hit.p.v])) + "</span> (" + finLink(hit.src, hit.src.form + " " + hit.src.filed) + ")" : "");
  });
}

function wireThesis(root) {
  paintSince();
  const p = PROFILE, st = p.status || {}, pillars = list((p.thesis || {}).pillars).length, breaks = list(p.invalidation), scene = root.querySelector(".wt-scene");
  if (!scene) return;
  const svg = scene.querySelector("svg"), pans = [...scene.querySelectorAll(".wt-pan")], right = pans[1], words = root.querySelector(".wt-say");
  const marked = breaks.flatMap((r, i) => (r.triggered === true ? [i] : [])), on = new Set(marked);
  let tilt = 0, run = 0;
  const weight = (i) => right.querySelector('[data-off="' + i + '"]'), chip = (i) => root.querySelector('[data-w="' + i + '"]');
  const lay = (i) => right.insertAdjacentHTML("beforeend", '<button type="button" class="wt ' + weightTone(breaks[i]) + '" data-off="' + i + '" aria-label="' + two("Take condition ", "Zdejmij warunek ") + (i + 1) + two(" off the scale", " z wagi") + '">' + (i + 1) + "</button>");
  const target = () => ([...on].some(i => breaks[i].effect === "broken") ? 13 : 12 * (on.size - pillars) / Math.max(on.size, pillars, 1));

  function draw(deg) {
    const W = scene.clientWidth || 420, H = 320, cx = W / 2, cy = 62, pw = Math.min(170, W * .42), arm = Math.min(W / 2 - pw / 2 - 2, 180), r = deg * Math.PI / 180, drop = 128;
    const ends = [[cx - arm * Math.cos(r), cy - arm * Math.sin(r)], [cx + arm * Math.cos(r), cy + arm * Math.sin(r)]];
    tilt = deg;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.style.height = H + "px";
    svg.innerHTML = `<path class="post" d="M${cx} ${cy}V${H - 26}"/><path class="base" d="M${cx - 64} ${H - 8}H${cx + 64}L${cx + 40} ${H - 26}H${cx - 40}Z"/><path class="beam" d="M${ends[0]}L${ends[1]}"/><circle class="piv" cx="${cx}" cy="${cy}" r="7"/>` +
      ends.map(([x, y]) => `<path class="rope" d="M${x} ${y}L${x - pw / 2 + 6} ${y + drop}M${x} ${y}L${x + pw / 2 - 6} ${y + drop}"/><path class="plate" d="M${x - pw / 2} ${y + drop}H${x + pw / 2}Q${x + pw / 2 - 14} ${y + drop + 16} ${x} ${y + drop + 16}T${x - pw / 2} ${y + drop}Z"/>`).join("");
    pans.forEach((pan, i) => { pan.style.width = pw + "px"; pan.style.transform = `translate(${ends[i][0] - pw / 2}px,${ends[i][1] + drop - 96}px)`; });
  }

  /* The verdict: the profile's own while its conditions lie as it left them, otherwise a "what if". */
  function tell() {
    const hit = [...on], n = hit.length, own = n === marked.length && marked.every(i => on.has(i)), worst = ["broken", "decide", "weakened"].find(e => hit.some(i => breaks[i].effect === e));
    const sides = plural(pillars, "pillar", PILLARS) + two(" on one side, ", " na jednej szali, ") + (n ? plural(n, "condition", CONDITIONS) : two("nothing", "nic")) + two(" on the other. ", " na drugiej. ");
    const title = own ? st.label || (st.value ? say("Thesis") + ": " + say(st.value) : two("The profile gives no status", "Profil nie podaje statusu"))
      : two("What if: ", "Co jeśli: ") + (worst ? two("thesis ", "teza ") + say(worst) : n ? plural(n, "condition", CONDITIONS) + two(" met", " na szali") : two("no condition met", "nic nie jest spełnione"));
    const why = own ? sides + invalidationSummary(breaks, p.as_of)
      : worst === "broken" ? two("The profile says a condition on the scale breaks the thesis by itself, so it tips whatever is on the other side.", "Profil mówi, że warunek na szali sam obala tezę, więc waga przechyla się bez względu na drugą stronę.")
      : sides + (worst === "decide" ? two("The profile says that calls for a decision.", "Profil mówi, że wymaga to decyzji.") : worst ? two("The profile says that weakens the thesis.", "Profil mówi, że to osłabia tezę.")
        : n ? two("The profile does not say what that does to the thesis.", "Profil nie mówi, co to robi z tezą.") : "");
    const tone = own ? STATUS_CLASS[st.value] : worst ? STATUS_CLASS[worst] : n ? "warn" : "";
    words.innerHTML = '<b class="' + (tone || "") + '">' + esc(title) + "</b><p>" + esc(why) + "</p>" + (own ? "" : '<button type="button" class="btn" data-reset>' + two("Back to the profile", "Wróć do profilu") + "</button>") +
      '<p class="hint">' + two("One weight is one item. The profile gives them no sizes.", "Jeden odważnik to jedna pozycja. Profil nie podaje ich wielkości.") + "</p>";
    right.querySelector("span").hidden = n > 0;
    breaks.forEach((r, i) => chip(i).setAttribute("aria-pressed", String(on.has(i))));
  }

  /* Lays weights on the scale or takes them off: each flies between its row and the pan while the beam turns. */
  function put(moves) {
    const start = tilt, from = moves.map(([i, up]) => (up ? chip(i) : weight(i)).getBoundingClientRect()), me = ++run;
    for (const [i, up] of moves) if (up) { on.add(i); lay(i); } else { on.delete(i); weight(i).remove(); }
    tell();
    const end = target();
    draw(end);
    if (CO.calm()) return;
    moves.forEach(([i, up], k) => {
      const el = up ? weight(i) : chip(i), at = el.getBoundingClientRect();
      CO.play(el, [{ transform: `translate(${from[k].left - at.left}px,${from[k].top - at.top}px)`, zIndex: 5 }, { transform: "none", zIndex: 5 }], { duration: 650, easing: CO.EASE.inout });
    });
    draw(start);
    CO.tween((k) => { if (me === run && scene.isConnected) draw(mixOf(start, end, k)); }, { duration: 800, ease: "inout", delay: moves[0][1] ? 250 : 0 });
  }
  root.querySelector(".wt-grid").addEventListener("click", (e) => {
    const w = e.target.closest("[data-w]"), off = e.target.closest("[data-off]");
    if (w) return put([[+w.dataset.w, !on.has(+w.dataset.w)]]);
    if (off) { put([[+off.dataset.off, false]]); return chip(off.dataset.off).focus({ preventScroll: true }); }
    if (!e.target.closest("[data-reset]")) return;
    put(breaks.flatMap((r, i) => (on.has(i) !== marked.includes(i) ? [[i, marked.includes(i)]] : [])));
    chip(0).focus({ preventScroll: true });
  });

  marked.forEach(lay);
  draw(target()); tell();
  onResize(scene, () => svg.viewBox.baseVal.width, () => draw(tilt));
  if (CO.calm()) return;
  const end = tilt, me = ++run;
  CO.enter(scene.querySelectorAll(".wt"), { gap: 110, delay: 250, duration: 550, easing: "cubic-bezier(.5,0,.8,.6)", frames: [{ opacity: 0, transform: "translateY(-150px)" }, { opacity: 1, transform: "none" }] });
  draw(0);
  CO.tween((k) => { if (me === run && scene.isConnected) draw(end * k); }, { duration: 1000, delay: 600 });
}

function invalidationSummary(rows, asOf) {
  if (!rows.length) return "";
  const hit = rows.filter(r => r.triggered === true).length, day = asOf ? two(" as of ", " na dzień ") + asOf : "";
  return (hit ? two(hit + " of " + rows.length + " triggered", "Spełnione " + hit + " z " + rows.length) : two("None triggered", "Żaden niespełniony")) + day + ".";
}

/* ------------------------------------------------- what is inside the tiles */

/* The Outlook is what the price rests on: guidance, consensus for the coming
   years, the market and demand, how the company is changing, what it bought and
   why, what the consensus requires and the next checkpoint. */
const hasOutlook = p => !!(p && (p.forward || p.guidance_track || p.hidden_assumption ||
  list(p.signals).some(s => s.kind === "roadmap")));

/* A titled part of a tile that has several. */
function section(title, sub, inner, cls) {
  return { title, html: '<section class="co-part' + (cls ? " " + cls : "") + '"><div class="cx-h"><h4 class="card-title">' + esc(title) + "</h4>" + (sub ? '<span class="hint">' + esc(sub) + "</span>" : "") + "</div>" + inner + "</section>" };
}

function outlookParts(p) {
  const n = p.glance && p.glance.next, checkpoint = p.status && p.status.next_checkpoint, f = p.forward || {};
  return [list(f.rows).length || f.principle || f.reading ? forwardView(f) : null, ...forwardExtras(f, p),
    p.hidden_assumption ? assumptionPart(p.hidden_assumption) : null, p.guidance_track ? guidanceTrack(p.guidance_track) : null,
    n || checkpoint ? section(say("Next checkpoint"), n ? n.date : "",
      "<p>" + esc(n ? n.event : checkpoint) + "</p>" + (n && list(n.watch).length ? '<ul class="glance-watch">' + list(n.watch).map(w => "<li>" + esc(w) + "</li>").join("") + "</ul>" : ""), "glance-next") : null].filter(Boolean);
}

/* "The market prices the future": a profile's forward-looking numbers (company
   guidance, consensus, price-to-forward-sales, price targets) with the rule that
   they weigh more than the trailing record. Optional `forward` block:
   {title, principle, rows: [{label, value, context}], reading}. */
function forwardView(f) {
  const rows = (f.rows || []).map(r => "<div><dt>" + esc(r.label) + '</dt><dd><b class="num">' + esc(r.value) + "</b>" + esc(r.context) + "</dd></div>").join("");
  return section(f.title || two("The market prices the future", "Rynek wycenia przyszłość"), f.hint || "", (f.principle ? '<p class="co-lede">' + esc(f.principle) + "</p>" : "") +
    (rows ? '<dl class="glance-facts">' + rows + "</dl>" : "") +
    (f.reading ? '<p class="co-note">' + esc(f.reading) + "</p>" : ""));
}

/* Small building blocks shared by the Overview and Outlook sections. */
const factList = list => list && list.length ? '<dl class="glance-facts">' + list.map(f => "<div><dt>" + esc(f.label) +
  '</dt><dd><b class="num">' + esc(f.value) + "</b>" + esc(f.context) + "</dd></div>").join("") + "</dl>" : "";
const pointList = list => list && list.length ? '<div class="reqs">' + list.map(x => '<div class="req"><b>' + esc(x.title) + "</b><p>" +
  esc(x.text) + "</p></div>").join("") + "</div>" : "";

/* A year-by-year table: {columns: ["FY2025", …], rows: [{label, values: […], note}], note, source}. */
function dataTable(t) {
  const cols = t.columns || [];
  const rows = (t.rows || []).map(r => "<tr><th>" + esc(r.label) + "</th>" +
    cols.map((_, i) => '<td class="num">' + esc((r.values || [])[i]) + "</td>").join("") + "</tr>").join("");
  const notes = (t.rows || []).filter(r => r.note).map(r => "<li><b>" + esc(r.label) + ":</b> " + esc(r.note) + "</li>").join("");
  return (rows ? '<div class="glance-table-wrap"><table class="glance-table data-table"><thead><tr><th></th>' +
      cols.map(c => "<th>" + esc(c) + "</th>").join("") + "</tr></thead><tbody>" + rows + "</tbody></table></div>" : "") +
    (notes ? '<ul class="data-notes">' + notes + "</ul>" : "") +
    (t.note ? '<p class="co-note">' + esc(t.note) + "</p>" : "") +
    (t.source ? '<p class="co-source">' + say("Source") + ": " + esc(t.source) + "</p>" : "");
}

/* What the company does and sells today: segments, customers, moat, competitors. */
function businessBody(b) {
  const segs = pointList(list(b.segments).map(s => ({ title: s.name + (s.share !== undefined && s.share !== null ? " · " + dec(s.share, 0) + "%" : ""), text: s.text })));
  const c = b.customers || {};
  const customers = c.concentration || (c.items || []).length ? '<div class="co-subhead">' + say("Customers") + "</div>" +
    (c.concentration ? '<p class="co-note">' + esc(c.concentration) + "</p>" : "") +
    pointList((c.items || []).map(i => ({ title: i.name + (i.share !== undefined && i.share !== null && i.share !== "" ? " · " + i.share + (typeof i.share === "number" ? "%" : "") : ""), text: i.text }))) : "";
  const partners = (b.partners || []).length ? '<div class="co-subhead">' + say("Partners") + "</div>" +
    pointList(b.partners.map(x => ({ title: x.name || x.title, text: x.text }))) : "";
  return (b.one_liner ? '<p class="co-lede">' + esc(b.one_liner) + "</p>" : "") +
    (segs ? '<div class="co-subhead">' + say("Segments") + "</div>" + segs : "") +
    customers +
    ((b.moat || []).length ? '<div class="co-subhead">' + say("Moat") + "</div>" + pointList(b.moat) : "") +
    ((b.competitors || []).length ? '<div class="co-subhead">' + say("Competitors") + "</div>" +
      pointList(b.competitors.map(x => ({ title: x.name + (x.ticker ? " (" + x.ticker + ")" : ""), text: x.text }))) : "") +
    partners;
}

/* Who runs it and whether they deliver: {ceo: {name, role, since, text}, assessment, items}. */
function managementBody(m) {
  const ceo = m.ceo ? '<div class="req mgmt-ceo"><b>' + esc(m.ceo.name) + (m.ceo.role ? " · " + esc(m.ceo.role) : "") +
    (m.ceo.since ? " · " + say("since") + " " + esc(m.ceo.since) : "") + "</b><p>" + esc(m.ceo.text) + "</p></div>" : "";
  return (m.assessment ? '<p class="co-lede">' + esc(m.assessment) + "</p>" : "") + ceo + pointList(m.items);
}

/* What the company does for shareholders, and how far ahead its orders reach. */
function shareholdersBody(p) {
  const sh = factList(p.shareholders), bl = factList(p.backlog);
  const block = (title, html) => html ? '<div class="glance-block"><div class="co-subhead">' + title + "</div>" + html + "</div>" : "";
  return '<div class="glance-grid' + (sh && bl ? "" : " one") + '">' + block(say("What it does for shareholders"), sh) +
    block(say("Backlog and order visibility"), bl) + "</div>";
}

function financialsBody(f) {
  return ((f.kpis || []).length ? '<div class="kpi-row">' + f.kpis.map(k => tile(k.label, k.value, k.sub)).join("") + "</div>" : "") +
    pointList(f.notes);
}

/* Management's roadmap goes to the Outlook; competitor moves and misreads have their own tile. */
const signalCards = cards => cards.length ? '<div class="reqs">' + cards.map(s => '<div class="req"><span class="signal-kind">' + esc(say("signal:" + s.kind)) +
  "</span><b>" + esc(s.title) + "</b><p>" + esc(s.text) + "</p>" +
  (s.date || s.source ? '<p class="co-source">' + esc([s.date, s.source, s.trust].filter(Boolean).join(" · ")) + "</p>" : "") +
  "</div>").join("") + "</div>" : "";

/* Forward-only blocks inside `forward`: consensus by year, market, change, acquisitions. */
function forwardExtras(f, p) {
  const deals = (f.acquisitions || []).map(a => '<div class="req"><b>' + esc([a.name, a.date, a.price].filter(Boolean).join(" · ")) + "</b>" +
    (a.why ? "<p><span class=\"signal-kind\">" + say("why") + "</span>" + esc(a.why) + "</p>" : "") +
    (a.status ? "<p><span class=\"signal-kind\">" + say("what shows so far") + "</span>" + esc(a.status) + "</p>" : "") + "</div>").join("");
  const roadmap = (p.signals || []).filter(s => s.kind === "roadmap");
  return [f.estimates ? section(f.estimates.title || say("Consensus for the coming years"), f.estimates.subtitle || "", dataTable(f.estimates)) : null,
    (f.market || []).length ? section(say("Market and demand"), say("what demand for the product rests on"), pointList(f.market)) : null,
    (f.transformation || []).length || roadmap.length ? section(say("How the company is changing"), say("new products, new markets, management's roadmap"),
      pointList(f.transformation) + signalCards(roadmap)) : null,
    deals ? section(say("Acquisitions"), say("what it bought and why"), '<div class="reqs">' + deals + "</div>") : null];
}

/* Result words in a profile ("beat", "miss", "good", …) to the badge colours. */
const TONE = { beat: "ok", good: "ok", watch: "warn", miss: "bad", bad: "bad" };
const chip = (result) => result ? '<span class="status-badge sm ' + (TONE[result] || "") + '">' + esc(say(result)) + "</span>" : "";

/* The first tile of a profile: what the company is, how the last quarter went,
   what the price pays, the balance sheet, what comes next and what changed —
   enough to know the situation without reading further. Every part optional. */
function glanceBody(p) {
  const g = p.glance;
  const q = g.quarter || {};
  const qRows = (q.rows || []).map(r => "<tr><th>" + esc(r.metric) + '</th><td class="num strong">' + esc(r.actual) +
    '</td><td class="num">' + esc(r.guidance) + '</td><td class="num">' + esc(r.consensus) + '</td><td class="num">' + esc(r.yoy) +
    "</td><td>" + chip(r.result) + "</td></tr>").join("");
  const quarter = qRows ? '<div class="glance-block"><div class="co-subhead">' + say("Last quarter") + " · " + esc(q.period) +
      (q.reported ? ", " + say("reported on") + " " + esc(q.reported) : "") + "</div>" +
    '<div class="glance-table-wrap"><table class="glance-table"><thead><tr><th></th><th>' + say("Reported") + "</th><th>" + say("Guided") +
    "</th><th>" + say("Consensus") + "</th><th>" + say("y/y") + "</th><th></th></tr></thead>" +
    "<tbody>" + qRows + "</tbody></table></div>" + (q.note ? '<p class="co-source">' + esc(q.note) + "</p>" : "") + "</div>" : "";

  const t = g.trend;
  const trend = t && (t.points || []).length ? '<div class="glance-block"><div class="co-subhead">' + esc(t.title || say("Revenue growth")) + "</div>" +
    '<div data-chart="trend"></div>' + chartKey(p, "trend") +
    (t.reading ? '<p class="co-note">' + esc(t.reading) + "</p>" : "") + "</div>" : "";

  const facts = (title, list) => list && list.length ? '<div class="glance-block"><div class="co-subhead">' + esc(title) + '</div><dl class="glance-facts">' +
    list.map(f => "<div><dt>" + esc(f.label) + '</dt><dd><b class="num">' + esc(f.value) + "</b>" + esc(f.context) + "</dd></div>").join("") +
    "</dl></div>" : "";

  const n = g.next;
  const next = n ? '<div class="glance-block glance-next"><div class="co-subhead">' + say("Next") + " · " + esc(n.date) + "</div><p>" + esc(n.event) + "</p>" +
    ((n.watch || []).length ? '<ul class="glance-watch">' + n.watch.map(w => "<li>" + esc(w) + "</li>").join("") + "</ul>" : "") + "</div>" : "";

  const ch = g.changes || [];
  const changes = ch.length ? '<div class="glance-block"><div class="co-subhead">' + say("What changed") + (g.changed_since ? " " + say("since") + " " + esc(g.changed_since) : "") +
    '</div><ul class="glance-changes">' + ch.map(c => '<li class="' + (TONE[c.tone] || "") + '"><span class="glance-date">' + esc(c.date) + "</span>" +
    esc(c.text) + "</li>").join("") + "</ul></div>" : "";

  return (g.verdict ? '<p class="glance-verdict">' + esc(g.verdict) + "</p>" : "") +
    (g.business ? '<p class="glance-business"><b>' + say("What it sells") + "</b>" + esc(g.business) + "</p>" : "") +
    (quarter ? '<div class="glance-grid one">' + quarter + "</div>" : "") +
    (g.valuation || g.balance ? '<div class="glance-grid">' + facts(say("What the price pays"), g.valuation) + facts(say("Balance sheet and cash"), g.balance) + "</div>" : "") +
    (trend || next ? '<div class="glance-grid">' + trend + next + "</div>" : "") +
    (changes ? '<div class="glance-grid one">' + changes + "</div>" : "") +
    (g.plan ? '<p class="glance-plan"><b>' + say("Plan") + "</b>" + esc(g.plan) + "</p>" : "");
}

/* Each quarter's guided range as a band and the reported figure as a dot, for
   revenue and EPS; then how the annual outlook moved, update by update. */
function guidanceTrack(gt) {
  // Up to three decimals, trailing zeros dropped: 2.475, 2.65, 4.7.
  const short = v => { const s = String(Number(num(v).toFixed(3))); return lang() === "pl" ? s.replace(".", ",") : s; };
  const bnRange = (lo, hi) => lang() === "pl" ? short(lo) + "–" + short(hi) + " mld $" : "$" + short(lo) + "–" + short(hi) + "B";
  const bnShort = v => lang() === "pl" ? short(v) + " mld $" : "$" + short(v) + "B";
  const verdict = (v, lo, hi) => v === null ? "" : v > hi ? "ok" : v >= lo ? "mid" : "bad";
  // The second metric is EPS unless the profile names another one, e.g.
  // {"label": "Marża brutto", "guided_label": "Prognoza marży", "unit": "pct"}.
  const second = gt.second || {};
  const fmt2 = v => second.unit === "pct" ? dec(v, 1) + "%" : second.unit === "bn" ? bnShort(v) : usd(v, 2);
  const range2 = (lo, hi) => second.unit === "pct" ? dec(lo, 1) + "–" + dec(hi, 1) + "%" : second.unit === "bn" ? bnRange(lo, hi)
    : lang() === "pl" ? dec(lo, 2) + "–" + dec(hi, 2) + " $" : "$" + lo.toFixed(2) + "–" + hi.toFixed(2);
  const hasSecond = (gt.rows || []).some(r => r.eps_low !== undefined);
  // A point guidance ("about $34.8B") still gets a visible band: ±2% of it.
  const range = (lo, hi, v) => {
    const w = (hi - lo) || Math.abs(hi) * 0.04 || 1, min = lo - w, max = hi + w;
    const pos = x => Math.max(0, Math.min(100, (x - min) / (max - min) * 100));
    return '<span class="gt-range" role="img" aria-label="' + esc(say("guided range") + " " + lo + "–" + hi + ", " +
      (v === null ? say("not reported yet") : say("reported") + " " + v)) + '">' +
      '<i class="gt-band" style="left:' + pos(lo) + "%;width:" + (pos(hi) - pos(lo)) + '%"></i>' +
      (v === null ? "" : '<i class="gt-dot ' + verdict(v, lo, hi) + '" style="left:' + pos(v) + '%"></i>') + "</span>";
  };
  const rows = (gt.rows || []).map(r => {
    const rl = num(r.rev_low), rh = num(r.rev_high), rv = numOrNull(r.rev);
    const el = num(r.eps_low), eh = num(r.eps_high), ev = numOrNull(r.eps);
    // A single guided figure reads "about $34.8B", a range "$2.475–2.625B".
    const about = lang() === "pl" ? "ok. " : "about ";
    return "<tr><th>" + esc(r.period) + '</th><td class="num">' + (rl === rh ? about + bnShort(rl) : bnRange(rl, rh)) +
      '</td><td class="gt-viz">' + range(rl, rh, rv) +
      '</td><td class="num strong">' + (rv === null ? say("pending") : bnShort(rv)) + "</td>" +
      (hasSecond ? (r.eps_low === undefined ? "<td></td><td></td><td></td>" :
        '<td class="num">' + (el === eh ? about + fmt2(el) : range2(el, eh)) + '</td><td class="gt-viz">' + range(el, eh, ev) +
        '</td><td class="num strong">' + (ev === null ? say("pending") : fmt2(ev)) + "</td>") : "") + "</tr>";
  }).join("");
  const table = rows ? '<div class="gt-wrap"><table class="gt-table"><thead><tr><th></th><th>' + say("Revenue guided") + "</th><th></th><th>" + say("Reported") + "</th>" +
    (hasSecond ? "<th>" + esc(second.guided_label || say("EPS guided")) + "</th><th></th><th>" + say("Reported") + "</th>" : "") +
    "</tr></thead><tbody>" + rows + "</tbody></table></div>" +
    '<div class="cx-key gt-key"><span><i class="k-band"></i>' + say("guided range") + '</span><span><i class="k-dot ok"></i>' + say("above the top") +
    '</span><span><i class="k-dot mid"></i>' + say("inside") + '</span><span><i class="k-dot bad"></i>' + say("below") + "</span></div>" : "";
  const paths = (gt.annual || []).map(a => {
    const steps = (a.path || []).map((v, i, all) => '<span class="gt-step' + (i === all.length - 1 && a.reported === undefined ? " last" : "") +
      '">' + bnShort(v) + "</span>");
    if (a.reported !== undefined) steps.push('<span class="gt-step reported">' + say("reported") + " " + bnShort(a.reported) + "</span>");
    return '<div class="gt-path"><b>' + esc(a.year) + "</b>" + steps.join('<i class="gt-arrow">→</i>') + "</div>";
  }).join("");
  return section(gt.title || say("Guidance track record"), gt.subtitle || "",
    table + (paths ? '<div class="co-subhead">' + say("Annual revenue outlook, one step per update") + '</div><div class="gt-paths">' + paths + "</div>" : "") +
    (gt.note ? '<p class="co-note">' + esc(gt.note) + "</p>" : "") +
    (gt.source ? '<p class="co-source">' + say("Source") + ": " + esc(gt.source) + "</p>" : ""));
}

/* The headline layer's result and the other layers beside it: ["W2 92/100",
   "W1 9/9 · W4 17/25 · W3 0.15"]. Built from the layers, so it cannot disagree
   with the scorecard itself. */
function scoreLine(s) {
  const layers = list(s.layers);
  const isRatio = l => l.ratio !== undefined;
  const plain = v => lang() === "pl" ? String(num(v)).replace(".", ",") : String(num(v));
  const result = l => l.id + " " + (isRatio(l) ? dec(l.ratio, 2) : plain(l.score) + "/" + plain(l.max));
  const scored = layers.filter(l => !isRatio(l));
  const head = layers.find(l => l.id === s.headline) ||
    scored.slice().sort((a, b) => num(b.max) - num(a.max))[0] || layers[0];
  if (!head) return null;
  return [result(head), scored.filter(l => l !== head).concat(layers.filter(l => isRatio(l) && l !== head)).map(result).join(" · ")];
}

/* "Reading between the lines": what the outlook needs next to what is guided. Rows
   on one scale: a bar from 0, or a stretch from low to high. */
function assumptionRows(rows, max, fmt) {
  const at = (v) => within(v / max * 100, 0, 100);
  return rows.map(r => '<div class="as-row"><span><b>' + esc(r.label) + "</b><small>" + esc(r.sub) + '</small></span><div class="as-track"><i class="' + r.kind + '" style="left:' + at(r.from || 0) + "%;width:" + (at(r.to) - at(r.from || 0)) + '%"></i>' +
      (at(r.to) > 70 ? '<em class="over" style="right:' + (100 - at(r.to)) + '%">' : '<em style="left:' + at(r.to) + '%">') + esc(r.text) + "</em></div></div>").join("") +
    '<div class="as-row"><span></span><div class="as-axis">' + [0, 1, 2, 3, 4].map(i => '<small style="left:' + i * 25 + '%">' + esc(fmt(max * i / 4)) + "</small>").join("") + "</div></div>";
}
function assumptionPart(a) {
  const pl = lang() === "pl", tag = say("Reading between the lines"), unitLine = a.unit ? '<p class="hint">' + esc(a.unit) + "</p>" : "";
  const wrap = (left) => section(a.title || tag, a.title ? tag : "", '<div class="as-body"><div>' + left + '</div><p class="co-lede">' + esc(a.text) + "</p></div>" + sourceLine(a.source));
  if (list(a.bars).length) {
    // A few labelled bars (reported, guided, what the outlook needs), for a profile that has no capacity-times-content story.
    const short = v => { const s = String(Number(num(v).toFixed(2))); return (a.prefix || "") + (pl ? s.replace(".", ",") : s) + (a.suffix || ""); };
    const rows = list(a.bars).map(b => ({ label: b.label || "", sub: b.sub || "", to: num(b.value), kind: { guided: "guide", needed: "need", implied: "need" }[b.kind] || "bar", text: short(b.value) }));
    return wrap(assumptionRows(rows, niceMax(Math.max(...rows.map(r => r.to)) * 1.08), short) + unitLine +
      keyHtml([["bar", say("reported")], ["guide", say("guidance")], ["need", say("what the outlook needs")]].filter(k => rows.some(r => r.kind === k[0]))));
  }
  const gw = num(a.gw), low = num(a.per_gw_low), high = num(a.per_gw_high), guided = num(a.guided), unit = a.capacity_unit || "units";
  const span = (lo, hi) => (pl ? lo + "–" + hi + " mld $" : "$" + lo + "–" + hi + "B"), cover = capacityCover(a);
  return wrap(assumptionRows([
      { label: pl ? "Prognoza" : "Guided", sub: a.guided_label || say("company guidance"), to: guided, kind: "bar", text: bn(guided, 0) },
      { label: gw + " " + unit + (pl ? " × zawartość" : " × content"), sub: span(low, high) + (pl ? " na " : " per ") + unit, from: gw * low, to: gw * high, kind: "need", text: span(gw * low, gw * high) },
    ], niceMax(Math.max(gw * high, guided, 1) * 1.05), v => (v ? bn(v, 0) : dollars(0))) + unitLine +
    (high > low && low > 0 && gw > 0 ? '<label class="as-slide"><span>' + two("Content per ", "Zawartość na ") + esc(unit) + '</span><input type="range" min="' + low + '" max="' + high + '" step="' + (high - low >= 5 ? 1 : .1) + '" value="' + (low + high) / 2 +
      '"><output class="num"></output></label>' : "") +
    // One square per unit of capacity: how many the guidance pays for.
    '<div class="as-cells" role="img" aria-label="' + esc(pl ? "Moc (" + unit + ") pokryta prognozą" : "Capacity (" + unit + ") covered by guidance") + '">' +
      Array.from({ length: within(Math.round(gw), 0, 120) }, (_, i) => '<i class="' + (i < cover.sure ? "on" : i < cover.most ? "half" : "") + '" title="' + esc(unit + " " + (i + 1)) + '"></i>').join("") + '</div><p class="as-say" aria-live="polite"></p>' +
    '<div class="cx-key"><span><i class="k-bar"></i>' + esc(pl ? "pokryte prognozą przy " + high + " mld $/" + unit + " (≈" + cover.sure + " " + unit + ")" : "paid for by guidance at $" + high + "B/" + unit + " (≈" + cover.sure + " " + unit + ")") +
    '</span><span><i class="k-half"></i>' + esc(pl ? "przy " + low + " mld $/" + unit + " (≈" + cover.most + " " + unit + ")" : "at $" + low + "B/" + unit + " (≈" + cover.most + " " + unit + ")") +
    '</span><span><i class="k-empty"></i>' + (pl ? "widoczne dla zarządu, poza prognozą" : "line of sight, not in guidance") + "</span></div>");
}
/* Units of capacity the guidance pays for at the dearest and at the cheapest content.
   The squares and the words below them both read this, so they cannot disagree. */
function capacityCover(a) {
  const guided = num(a.guided), high = num(a.per_gw_high), low = num(a.per_gw_low);
  return { sure: high ? Math.floor(guided / high) : 0, most: low ? Math.round(guided / low) : 0 };
}
/* The slider moves inside the range management itself gave. */
function wireAssumption(root) {
  const input = root.querySelector(".as-slide input"), a = PROFILE.hidden_assumption;
  if (!input) return;
  const cells = [...root.querySelectorAll(".as-cells i")], unit = a.capacity_unit || "units", gw = num(a.gw);
  const paint = () => {
    const per = num(input.value), paid = num(a.guided) / per, each = bn(per, per % 1 ? 1 : 0), all = bn(gw * per, 0), share = dec(paid / gw * 100, 0) + "%";
    cells.forEach((c, i) => c.style.setProperty("--f", within(paid - i, 0, 1)));
    root.querySelector(".as-slide output").textContent = each;
    root.querySelector(".as-say").textContent = two(`At ${each} per ${unit} the ${gw} ${unit} are worth ${all}, and the guidance pays for ${dec(paid, 1)} ${unit} of them (${share}).`,
      `Przy ${each} na ${unit} te ${gw} ${unit} są warte ${all}, a prognoza pokrywa ${dec(paid, 1)} ${unit} (${share}).`);
  };
  input.addEventListener("input", paint);
  paint();
}

function scorecard(s) {
  return '<div class="layers">' + (s.layers || []).map(l => {
    if (l.ratio !== undefined) {
      const ratio = num(l.ratio), bench = num(l.benchmark);
      const scale = Math.max(bench * 1.2, ratio * 1.2) || 1;
      return '<div class="layer"><div class="layer-top"><b>' + esc(l.id) + " · " + esc(l.name) + '</b><span class="num">' + dec(ratio, 2) +
        '</span></div><div class="layer-what">' + esc(l.what) + "</div>" +
        '<div class="ratio-track"><i class="ratio-good" style="width:' + (bench / scale * 100) + '%"></i>' +
        '<span class="ratio-mark" style="left:' + (ratio / scale * 100) + '%" title="' + ratio + '"></span>' +
        '<span class="ratio-bench" style="left:' + (bench / scale * 100) + '%">' + say("benchmark") + " " + dec(bench, 2) + "</span></div></div>";
    }
    const score = num(l.score), max = num(l.max);
    const share = max ? Math.max(0, Math.min(score / max, 1)) : 0;
    const plain = v => lang() === "pl" ? String(v).replace(".", ",") : String(v);
    return '<div class="layer"><div class="layer-top"><b>' + esc(l.id) + " · " + esc(l.name) + '</b><span class="num">' + plain(score) + " / " + plain(max) +
      '</span></div><div class="layer-what">' + esc(l.what) + "</div>" +
      '<div class="layer-track"><i class="' + (share >= 0.85 ? "ok" : share >= 0.6 ? "mid" : "low") + '" style="width:' + (share * 100) + '%"></i></div></div>';
  }).join("") + "</div>";
}

function riskCard(r) {
  return '<div class="risk"><div class="risk-metric num">' + esc(r.metric) + '</div><div class="risk-metric-label">' + esc(r.metric_label) +
    "</div><b>" + esc(r.title) + "</b><p>" + esc(r.text) + "</p></div>";
}

/* Questions the facts do not settle: two readings side by side, and what
   would have to be known to decide between them. */
function disputes(open) {
  const reading = (r, tag) => '<div class="reading"><span class="reading-tag">' + tag + "</span><b>" + esc(r && r.label) + "</b><p>" + esc(r && r.text) + "</p></div>";
  return '<div class="disputes">' +
    open.map(d => '<div class="dispute"><div class="dispute-q">' + esc(d.question) + "</div>" +
      '<div class="readings">' + reading(d.reading_a, say("Reading A")) + reading(d.reading_b, say("Reading B")) + "</div>" +
      (d.unknown ? '<p class="dispute-unknown"><span>' + say("What is not known") + "</span> " + esc(d.unknown) + "</p>" : "") + "</div>").join("") +
    "</div>";
}

function callBody(c) {
  const quotes = list(c.quotes);
  return '<div class="call' + (quotes.length ? "" : " one") + '"><ol class="takeaways">' + list(c.takeaways).map(t => "<li>" + esc(t) + "</li>").join("") + "</ol>" +
    (quotes.length ? '<div class="call-quotes">' + quotes.map(q =>
      '<blockquote class="call-quote">“' + esc(q.text) + '”<cite>' + esc(q.who) + "</cite></blockquote>").join("") + "</div>" : "") +
    "</div>" + sourceLine(c.source);
}

/* The scorecard's bars run to their score when the tile opens. */
function growLayers(root) {
  root.querySelectorAll(".layer-track i, .ratio-good").forEach((e, i) => CO.play(e, [{ width: 0 }, {}], { duration: 750, delay: 150 + i * 80 }));
  root.querySelectorAll(".ratio-mark").forEach(e => CO.play(e, [{ left: "100%" }, {}], { duration: 800, delay: 300 }));
}

/* ------------------------------------------------------------ transcript */

/* Which quarters are saved, which were checked and had nothing, which to
   offer. Normalised so a missing list never breaks the view. */
async function fetchOverview(ticker) {
  try {
    const o = await api("/api/transcript?ticker=" + encodeURIComponent(ticker));
    return Object.assign({}, o, { cached: o.cached || [], missed: o.missed || {}, quarters: o.quarters || [] });
  } catch (e) {
    return false;
  }
}

function renderTranscript() {
  const box = $("co-transcript");
  if (!box) return;
  const t = TRANSCRIPT, overview = t.overview;
  if (!overview) {
    box.innerHTML = '<p class="hint">' + (overview === null ? "Loading…" : "The transcripts are not available right now. Open the company again to retry.") + "</p>";
    return;
  }
  const focus = box.contains(document.activeElement) ? document.activeElement.id : "";

  const selected = t.doc ? t.doc.quarter : overview.default;
  const options = overview.quarters.map(q => {
    const note = overview.cached.includes(q) ? " · saved"
      : overview.missed[q] ? " · no transcript (checked " + overview.missed[q] + ")" : "";
    return '<option value="' + esc(q) + '"' + (q === selected ? " selected" : "") + ">" + esc(q + note) + "</option>";
  }).join("");
  const controls = '<div class="tr-controls"><label class="hint" for="tr-quarter">Quarter</label>' +
    '<select id="tr-quarter">' + options + "</select>" +
    '<button class="btn btn-primary" type="button" id="tr-load"' + (t.busy ? " disabled" : "") + "></button>" +
    '<span class="hint" id="tr-status">' + esc(t.busy ? "Fetching…" : "") + "</span></div>";
  const keyForm = overview.has_key ? "" :
    '<form class="tr-key" id="tr-key-form"><div><b>Add a free Alpha Vantage key</b><p class="hint">Get one at alphavantage.co (free tier, a few calls a day). ' +
    "It is saved in <code>secrets.json</code> next to your data, never shown again and never committed.</p></div>" +
    '<input type="password" id="tr-key" autocomplete="off" placeholder="API key" aria-label="Alpha Vantage API key">' +
    '<button class="btn" type="submit">Save key</button></form>';
  const error = t.error ? '<div class="banner tr-error" role="alert">' + esc(t.error) + "</div>" : "";

  let reader = "";
  if (t.doc) {
    const q = t.query.trim().toLowerCase();
    const turns = (t.doc.turns || []).filter(x => !q || (x.speaker + " " + x.content).toLowerCase().includes(q));
    reader = '<div class="tr-bar"><input type="search" id="tr-search" placeholder="Search the call" aria-label="Search the call" value="' + esc(t.query) + '">' +
      '<span class="hint">' + (q ? turns.length + " of " + t.doc.turns.length + " turns match" : t.doc.turns.length + " turns") +
      " · " + esc(t.doc.source) + ", fetched " + esc((t.doc.fetched_at || "").slice(0, 10)) +
      (t.doc.from_cache ? " · opened from the saved copy" : "") + "</span></div>" +
      '<div class="tr-turns">' + turns.map(x => '<div class="turn"><div class="turn-who"><b>' + esc(x.speaker) + "</b><span>" + esc(x.title) + "</span></div>" +
        "<p>" + highlight(x.content, q) + "</p></div>").join("") + "</div>";
  }
  box.innerHTML = controls + keyForm + error + reader;

  const sel = $("tr-quarter"), btn = $("tr-load");
  const label = () => {
    btn.textContent = overview.cached.includes(sel.value) ? "Open saved"
      : overview.missed[sel.value] ? "Check again" : "Fetch transcript";
  };
  label();
  sel.addEventListener("change", label);
  btn.addEventListener("click", () => loadTranscript(sel.value, !overview.cached.includes(sel.value)));
  if ($("tr-key-form")) $("tr-key-form").addEventListener("submit", saveKey);
  if ($("tr-search")) {
    const input = $("tr-search");
    input.addEventListener("input", () => {
      t.query = input.value;
      const at = input.selectionStart;
      renderTranscript();
      $("tr-search").setSelectionRange(at, at);
    });
  }
  if (focus && $(focus)) $(focus).focus({ preventScroll: true });          // redrawn under the keyboard: stay where you were
}

/* Matches are found in the raw text, then every piece is escaped on its own,
   so a search for "amp" or "quot" never lands inside an entity. */
function highlight(text, q) {
  const raw = String(text === null || text === undefined ? "" : text);
  if (!q) return esc(raw);
  const pattern = new RegExp("(" + q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "gi");
  // split() with a capturing group puts the matches at the odd indexes.
  return raw.split(pattern).map((part, i) => i % 2 ? "<mark>" + esc(part) + "</mark>" : esc(part)).join("");
}

async function loadTranscript(quarter, fromNetwork) {
  const t = TRANSCRIPT, ticker = COMPANY;
  t.busy = true; t.error = "";
  renderTranscript();
  let failedFetch = false;
  try {
    const res = fromNetwork
      ? await api("/api/transcript/fetch", { ticker, quarter })
      : await api("/api/transcript?ticker=" + encodeURIComponent(ticker) + "&quarter=" + encodeURIComponent(quarter));
    if (COMPANY !== ticker) return;
    if (!res.doc) throw new Error("that quarter is not saved yet — fetch it first");
    t.doc = res.doc;
    if (!t.overview.cached.includes(quarter)) t.overview.cached.unshift(quarter);
    delete t.overview.missed[quarter];
  } catch (e) {
    t.error = e.message;
    failedFetch = fromNetwork;
  }
  // A failed fetch may have been recorded as "no transcript for this quarter";
  // ask again so the quarter list shows it.
  if (failedFetch && COMPANY === ticker) {
    const fresh = await fetchOverview(ticker);
    if (fresh && COMPANY === ticker) t.overview = fresh;
  }
  t.busy = false;
  if (COMPANY === ticker) { renderTranscript(); paintTiles(); }
}

async function saveKey(e) {
  e.preventDefault();
  const input = $("tr-key");
  try {
    await api("/api/key", { key: input.value });
    TRANSCRIPT.overview.has_key = true;
    TRANSCRIPT.error = "";
  } catch (err) {
    TRANSCRIPT.error = err.message;
  }
  input.value = "";
  renderTranscript();
}
