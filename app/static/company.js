/* Company view: one company at a time — its position, its company profile if
   there is one, and earnings-call transcripts on request.

   Loaded after app.js and leans on it: $, api, SERVER, computed, money, pct,
   TABS, showTab. The profile is a JSON file the app only displays; it is
   written elsewhere (by hand, or by whatever research workflow you use), which
   is why every value from it is escaped (strings) or coerced with Number()
   (figures) before it touches the page.

   Charts are hand-drawn SVG: no library, nothing fetched, works offline. */

let COMPANY = null;           // ticker on screen
let PROFILE = null;           // its profile, null when it has none, undefined while loading
let TRANSCRIPT = null;        // {overview, doc, query, busy, error}
let COMPANY_FROM = "overview"; // the tab the back button returns to
let COMPANY_TAB = "overview";  // Overview, Report or Sources of the company on screen (report.js)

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

TABS.push("company");
$("tab-company").addEventListener("click", () => showTab("company"));

async function openCompany(ticker, from, fromHistory) {
  COMPANY = ticker;
  COMPANY_FROM = from || "overview";
  COMPANY_TAB = "overview";
  PROFILE = undefined;
  TRANSCRIPT = { overview: null, doc: null, query: "", busy: false, error: "" };
  $("tab-company").hidden = false;
  $("tab-company-ticker").textContent = ticker;
  showTab("company", fromHistory);
  window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" });
  renderCompany();
  const [company, overview] = await Promise.all([
    api("/api/company?ticker=" + encodeURIComponent(ticker)).catch(() => ({ profile: null })),
    fetchOverview(ticker),
  ]);
  if (COMPANY !== ticker) return;               // another company was opened meanwhile
  PROFILE = company.profile || null;
  TRANSCRIPT.overview = overview;
  renderCompany();
  // A saved transcript opens by itself — reading the cache costs nothing.
  if (overview && overview.cached.length) loadTranscript(overview.cached[0], false);
}

/* Called by app.js after every render: demo banner, and live figures on an
   open company view (prices move; the rest of the view stays put). */
function afterRender(state) {
  $("demo-banner").hidden = !(SERVER && SERVER.demo);
  if (COMPANY && $("co-position")) $("co-position").innerHTML = positionTiles(state);
}

/* ------------------------------------------------------------------ view */
function renderCompany() {
  const panel = $("panel-company");
  const state = computed();
  const row = state.rows.find(r => r.t === COMPANY);
  const w = !row && typeof researched === "function" ? researched(COMPANY) : null;
  const name = PROFILE ? PROFILE.name : (row ? row.name : (w ? w.name : COMPANY));
  const status = PROFILE && PROFILE.status;
  const profileNote = PROFILE === undefined ? "" :
    PROFILE ? " · " + say("company profile as of") + " " + esc(PROFILE.as_of) : " · no company profile";

  panel.innerHTML =
    '<section class="card co-head">' +
      '<div class="co-head-top">' +
        '<span class="co-avatar lg" style="background:' + (row ? esc(row.col) : "var(--blue)") + '">' + esc(COMPANY.slice(0, 2)) + "</span>" +
        '<div><div class="pf-title">' + esc(name) + '</div><div class="pf-sub"><span class="tkr">' + esc(COMPANY) + "</span>" +
          profileNote + "</div></div>" +
        (status ? statusBadge(status.value, status.label) : "") +
        '<span class="co-head-actions">' +
          (typeof researched === "function" && researched(COMPANY) ? analysisLink(COMPANY) : "") +
          '<button class="btn" type="button" id="co-back">← ' + ({ watch: "Watchlist", holdings: "Holdings" }[COMPANY_FROM] || "Overview") + "</button>" +
        "</span>" +
      "</div>" +
      (PROFILE ? '<p class="co-headline">' + esc(PROFILE.headline) + "</p>" : "") +
    "</section>" +
    '<div class="kpi-row co-kpis" id="co-position">' + positionTiles(state) + "</div>" +
    '<div class="co-tabs" id="co-tabs" role="tablist"></div><div id="co-body"></div>';

  $("co-back").addEventListener("click", () => showTab(COMPANY_FROM));
  renderCompanyBody();
}

/* The tabs of one company: Overview always; Report when the profile has an
   article, Sources when it lists any (report.js draws both). */
function companyTabs() {
  const tabs = [["overview", "Overview"]];
  if (PROFILE && PROFILE.report && (PROFILE.report.sections || []).length) tabs.push(["report", "Report"]);
  tabs.splice(1, 0, ["financials", "Financials"]);                        // financials.js
  if (hasOutlook(PROFILE)) tabs.splice(2, 0, ["outlook", "Outlook"]);
  if (PROFILE && Array.isArray(PROFILE.sources) && PROFILE.sources.length) tabs.push(["sources", "Sources"]);
  return tabs;
}

/* The Outlook tab is what the price rests on: guidance, consensus for the coming
   years, the market and demand, how the company is changing, what it bought and
   why, what the consensus requires and the next checkpoint. The Overview keeps
   how the company works today. */
const hasOutlook = p => !!(p && (p.forward || p.guidance_track || p.hidden_assumption ||
  (p.signals || []).some(s => s.kind === "roadmap")));

function outlookSections(p) {
  const n = p.glance && p.glance.next;
  const next = n || (p.status && p.status.next_checkpoint) ? section(say("Next checkpoint"), n ? n.date : "",
    (n ? "<p>" + esc(n.event) + "</p>" : "") +
    (n && (n.watch || []).length ? '<ul class="glance-watch">' + n.watch.map(w => "<li>" + esc(w) + "</li>").join("") + "</ul>" : "") +
    (!n ? "<p>" + esc(p.status.next_checkpoint) + "</p>" : ""), "glance-next") : "";
  const f = p.forward || {};
  return (p.forward ? forwardView(f) : "") + forwardExtras(f, p) +
    (p.hidden_assumption ? assumptionCard(p.hidden_assumption) : "") +
    (p.guidance_track ? guidanceTrack(p.guidance_track) : "") + next;
}

function setCompanyTab(name, fromHistory) {
  if (name === COMPANY_TAB) return;
  COMPANY_TAB = name;
  if (!fromHistory) navPush("company");
  renderCompanyBody();
}

function renderCompanyBody() {
  const bar = $("co-tabs"), body = $("co-body");
  if (!bar || !body) return;
  const tabs = companyTabs();
  if (!tabs.some(t => t[0] === COMPANY_TAB)) COMPANY_TAB = "overview";
  bar.hidden = tabs.length < 2;
  bar.innerHTML = tabs.map(([id, label]) => '<button type="button" role="tab" class="co-tab" data-tab="' + id + '" aria-selected="' +
    (id === COMPANY_TAB) + '">' + esc(say(label)) + "</button>").join("");
  bar.querySelectorAll(".co-tab").forEach(b => b.addEventListener("click", () => {
    closePop();
    setCompanyTab(b.dataset.tab);
    bar.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
  }));
  closePop();
  if (COMPANY_TAB === "report") body.innerHTML = renderReport(PROFILE);
  else if (COMPANY_TAB === "sources") body.innerHTML = renderSources(PROFILE);
  else if (COMPANY_TAB === "outlook") body.innerHTML = outlookSections(PROFILE);
  else if (COMPANY_TAB === "financials") renderFinancials(body);           // financials.js
  else {
    body.innerHTML = '<section class="card co-price" id="co-price"></section>' +
      '<section class="card co-news" id="co-news"></section>' +
      (PROFILE === undefined ? "" : PROFILE ? profileSections(PROFILE) : noProfile()) +
      '<section class="card co-section" id="co-transcript"></section>';
    renderTranscript();
    if (typeof renderPrice === "function") renderPrice();                  // price.js
    if (typeof renderNews === "function") renderNews();                    // news.js
  }
}

/* Price, weight against target, profit — and the thesis status, which is the
   profile's verdict on the same position. */
function positionTiles(state) {
  const r = state.rows.find(x => x.t === COMPANY);
  let tiles;
  if (!r) {
    // A researched company carries its own price (watchlist.js); one that is
    // neither held nor researched has nothing to show but that fact.
    const w = typeof researched === "function" ? researched(COMPANY) : null;
    const priced = w && w.price !== null && w.price !== undefined;
    tiles = (w ? tile("Last price", priced ? money(w.price) : "no quote",
                      priced ? stampText(w) + (w.source ? " · " + w.source : "") : "fetch prices to value it") : "") +
      tile("Position", "not held", !w ? "this company is not in the active portfolio"
        : w.hidden ? "researched, set aside — hidden from the watchlist" : "researched — on your watchlist");
  } else {
    const weight = r.w !== null && r.w !== undefined ? r.w.toFixed(2) + "%" : "—";
    const target = r.parked || r.target === null || r.target === undefined ? say("no target") : r.target.toFixed(2) + "%";
    const drift = r.d === null || r.d === undefined ? say("no drift to show")
      : say("drift") + " " + pct(r.d, 2).replace("%", " pp") + " · " + say(r.d > 0 ? "over target" : r.d < 0 ? "under target" : "on target");
    tiles = tile(say("Last price"), r.priced ? money(r.price) : say("no quote"), r.priced ? (r.source || "") : say("fetch prices to value it")) +
      tile(say("Weight / target"), weight + " / " + target, drift) +
      tile(say("Unrealised profit"), r.pl === null ? "—" : money(r.pl, true),
           r.basis ? pct(r.pl / r.basis * 100, 2) + " " + say("vs your average price") : "");
  }
  return tiles + statusTile();
}

function statusTile() {
  if (PROFILE === undefined) return tile("Thesis status", "…", "loading the company profile");
  const s = PROFILE && PROFILE.status;
  if (!s) return tile(say("Thesis status"), "—", PROFILE ? "the profile gives no status" : "no company profile");
  const sub = [s.reviewed ? say("reviewed") + " " + s.reviewed : "", s.next_review ? say("next review") + " " + s.next_review : ""]
    .filter(Boolean).join(" · ");
  return tile(say("Thesis status"), s.label || s.value, sub, "kpi-status " + (STATUS_CLASS[s.value] || ""));
}

/* Every argument is escaped here, so callers pass plain text. */
function tile(label, value, sub, cls) {
  return '<div class="card kpi' + (cls ? " " + esc(cls) : "") + '"><div class="kpi-label">' + esc(label) + "</div>" +
    '<div class="kpi-value num">' + esc(value) + '</div><div class="kpi-sub">' + esc(sub || "") + "</div></div>";
}

const STATUS_CLASS = { confirmed: "ok", weakened: "warn", decide: "bad", broken: "bad" };
function statusBadge(value, label) {
  return '<span class="status-badge ' + (STATUS_CLASS[value] || "") + '">' + esc(label || value) + "</span>";
}

function noProfile() {
  return '<section class="card co-section co-empty"><div class="card-title">No company profile for ' + esc(COMPANY) + "</div>" +
    '<p class="hint">Profiles are optional. A company gets one when its research folder holds a <code>' + esc(COMPANY) +
    '/profil.json</code>, or a <code>' + esc(COMPANY) + '.json</code> sits in the <code>companies/</code> folder next to the portfolio data — see the demo’s AVGO for the shape. ' +
    (typeof researched === "function" && researched(COMPANY) ? "Until then the full analysis is one click away, top right. " : "") +
    "Transcripts below work for every company.</p></section>";
}

function section(title, sub, inner, cls) {
  return '<section class="card co-section' + (cls ? " " + cls : "") + '"><div class="co-section-head"><span class="card-title">' +
    esc(title) + "</span>" + (sub ? '<span class="hint">' + esc(sub) + "</span>" : "") + "</div>" + inner + "</section>";
}

function chartCard(c, svg, wide) {
  return '<section class="card co-chart' + (wide ? " wide" : "") + '"><div class="co-section-head"><span class="card-title">' +
    esc(c.title) + '</span><span class="hint">' + esc(c.subtitle || "") + "</span></div>" + svg +
    (c.note ? '<p class="co-note">' + esc(c.note) + "</p>" : "") +
    '<p class="co-source">' + say("Source") + ": " + esc(c.source || "") + "</p></section>";
}

/* The five charts a profile may carry, in the order the Overview lays them out. */
const CHART_KEYS = ["quarterly_revenue", "segments", "operating_margin", "annual_revenue", "debt_maturity"];

/* One chart card by its key, "" when the profile has none. The Overview and the
   report (a block {type: "chart", ref}) both draw through here. `over` replaces
   the card's wording (title, subtitle, note, source) and nothing else: a report
   that cites different sources than the chart's own note says so in its own words,
   while the bars stay the chart's. */
function chartHtml(p, key, over) {
  if (!(p.charts || {})[key]) return "";
  const c = Object.assign({}, p.charts[key], over || {});
  switch (key) {
    case "quarterly_revenue": return chartCard(c, quarterlyChart(c), true);
    case "segments": return chartCard(c, segmentsChart(c));
    case "operating_margin": return chartCard(c, simpleBars(c, "period", v => dec(v, 1) + "%", { highlightLast: true, dip: c.mark_dip !== false }));
    case "annual_revenue": return chartCard(c, annualChart(c));
    case "debt_maturity": {
      // Debt in millions for a company whose whole debt would round to "$0.7B".
      const label = v => !v ? usd(0, 0) : c.unit === "M"
        ? (lang() === "pl" ? dec(v, v < 100 ? 1 : 0) + " mln $" : "$" + v.toFixed(v < 100 ? 1 : 0) + "M") : billions(v);
      return chartCard(c, simpleBars(c, "year", label, { tone: "purple" }));
    }
    default: return "";
  }
}

function profileSections(p) {
  const thesis = p.thesis || {};
  const kpiList = p.kpis || [];
  // A kpi entry {"from": "scorecard"} marks where the scorecard tile goes;
  // without one, a profile that has a scorecard gets the tile at the end.
  const kpis = kpiList.map(k => k.from === "scorecard" ? (p.scorecard ? scorecardTile(p.scorecard) : "")
                                                       : tile(k.label, k.value, k.sub, "kpi-soft")).join("") +
    (p.scorecard && !kpiList.some(k => k.from === "scorecard") ? scorecardTile(p.scorecard) : "");
  const pillars = (thesis.pillars || []).map((x, i) =>
    '<div class="pillar"><span class="pillar-n">' + (i + 1) + "</span><b>" + esc(x.title) + "</b><p>" + esc(x.text) + "</p></div>").join("");
  const requires = (thesis.requires || []).map(x =>
    '<div class="req"><b>' + esc(x.title) + "</b><p>" + esc(x.text) + "</p></div>").join("");

  return (p.glance ? glanceSection(p.glance) : "") +
    '<div class="kpi-row co-kpis">' + kpis + "</div>" +
    section(say("Thesis"), say("why hold it") + (p.status && p.status.reviewed ? " · " + say("reviewed") + " " + p.status.reviewed : ""),
      '<p class="co-lede">' + esc(thesis.summary) + '</p><div class="pillars">' + pillars + "</div>" +
      (p.status && p.status.next_checkpoint ? '<div class="checkpoint"><span>' + say("Next checkpoint") + "</span> " + esc(p.status.next_checkpoint) + "</div>" : "")) +
    (p.business ? businessSection(p.business) : "") +
    (p.management ? managementSection(p.management) : "") +
    shareholdersSection(p) +
    (p.track_record ? section(p.track_record.title || say("Track record"), say("does it hold up over the years"), dataTable(p.track_record)) : "") +
    '<div class="co-grid">' + CHART_KEYS.map(k => chartHtml(p, k)).join("") + "</div>" +
    (p.financials ? financialsSection(p.financials) : "") +
    (p.scorecard ? section(say("Scorecard"), p.scorecard.method, scorecard(p.scorecard)) : "") +
    section(say("What has to stay true"), say("the conditions the thesis rests on"),
      '<div class="reqs">' + requires + "</div>" + invalidationChecklist(p.invalidation || [], p.as_of)) +
    section(say("Risks"), say("what could make this wrong"),
      '<div class="risks">' + (p.risks || []).map(riskCard).join("") + "</div>" + disputes(p.disputes || [])) +
    signalsSection((p.signals || []).filter(s => s.kind !== "roadmap"), say("Signals"), say("competition and what the market may misread")) +
    (p.call ? callCard(p.call) : "") +
    '<p class="co-disclaimer">' + esc(p.disclaimer || "") + " " +
      (p.sources || []).map(s => esc(s.doc) + " (" + esc(s.id) + ", " + esc(s.date) + ")").join(" · ") + "</p>";
}

/* "The market prices the future": a profile's forward-looking numbers (company
   guidance, consensus, price-to-forward-sales, price targets) with the rule that
   they weigh more than the trailing record. Optional `forward` block:
   {title, principle, rows: [{label, value, context}], reading}. */
function forwardView(f) {
  const rows = (f.rows || []).map(r => "<div><dt>" + esc(r.label) + '</dt><dd><b class="num">' + esc(r.value) + "</b>" + esc(r.context) + "</dd></div>").join("");
  return section(f.title || "Rynek wycenia przyszłość", f.hint || "", (f.principle ? '<p class="co-lede">' + esc(f.principle) + "</p>" : "") +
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
function businessSection(b) {
  const segs = (b.segments || []).map(s => '<div class="pillar"><b>' + esc(s.name) + (s.share !== undefined && s.share !== null ? " · " + dec(s.share, 0) + "%" : "") +
    "</b><p>" + esc(s.text) + "</p></div>").join("");
  const c = b.customers || {};
  const customers = c.concentration || (c.items || []).length ? '<div class="co-subhead">' + say("Customers") + "</div>" +
    (c.concentration ? '<p class="co-note">' + esc(c.concentration) + "</p>" : "") +
    pointList((c.items || []).map(i => ({ title: i.name + (i.share !== undefined && i.share !== null && i.share !== "" ? " · " + i.share + (typeof i.share === "number" ? "%" : "") : ""), text: i.text }))) : "";
  const partners = (b.partners || []).length ? '<div class="co-subhead">' + say("Partners") + "</div>" +
    pointList(b.partners.map(x => ({ title: x.name || x.title, text: x.text }))) : "";
  return section(say("Business"), say("what it does and sells today"),
    (b.one_liner ? '<p class="co-lede">' + esc(b.one_liner) + "</p>" : "") +
    (segs ? '<div class="co-subhead">' + say("Segments") + '</div><div class="pillars">' + segs + "</div>" : "") +
    customers +
    ((b.moat || []).length ? '<div class="co-subhead">' + say("Moat") + "</div>" + pointList(b.moat) : "") +
    ((b.competitors || []).length ? '<div class="co-subhead">' + say("Competitors") + "</div>" +
      pointList(b.competitors.map(x => ({ title: x.name + (x.ticker ? " (" + x.ticker + ")" : ""), text: x.text }))) : "") +
    partners);
}

/* Who runs it and whether they deliver: {ceo: {name, role, since, text}, assessment, items}. */
function managementSection(m) {
  const ceo = m.ceo ? '<div class="pillar mgmt-ceo"><b>' + esc(m.ceo.name) + (m.ceo.role ? " · " + esc(m.ceo.role) : "") +
    (m.ceo.since ? " · " + say("since") + " " + esc(m.ceo.since) : "") + "</b><p>" + esc(m.ceo.text) + "</p></div>" : "";
  return section(say("Management"), say("who runs it and whether they deliver"),
    (m.assessment ? '<p class="co-lede">' + esc(m.assessment) + "</p>" : "") + ceo + pointList(m.items));
}

/* What the company does for shareholders, and how far ahead its orders reach. */
function shareholdersSection(p) {
  const sh = factList(p.shareholders), bl = factList(p.backlog);
  if (!sh && !bl) return "";
  const block = (title, html) => html ? '<div class="glance-block"><div class="co-subhead">' + title + "</div>" + html + "</div>" : "";
  return section(say("Shareholders and backlog"), say("capital returns, dilution, order book"),
    '<div class="glance-grid' + (sh && bl ? "" : " one") + '">' + block(say("What it does for shareholders"), sh) +
    block(say("Backlog and order visibility"), bl) + "</div>");
}

function financialsSection(f) {
  return section(say("Financials"), say("cash, debt, dilution"),
    ((f.kpis || []).length ? '<div class="kpi-row">' + f.kpis.map(k => tile(k.label, k.value, k.sub, "kpi-soft")).join("") + "</div>" : "") +
    pointList(f.notes));
}

/* Management roadmap goes to Outlook; competitor moves and misreads stay in Overview. */
const signalCards = list => list.length ? '<div class="reqs">' + list.map(s => '<div class="req"><span class="signal-kind">' + esc(say("signal:" + s.kind)) +
  "</span><b>" + esc(s.title) + "</b><p>" + esc(s.text) + "</p>" +
  (s.date || s.source ? '<p class="co-source">' + esc([s.date, s.source, s.trust].filter(Boolean).join(" · ")) + "</p>" : "") +
  "</div>").join("") + "</div>" : "";
const signalsSection = (list, title, sub) => list.length ? section(title, sub, signalCards(list)) : "";

/* Forward-only blocks inside `forward`: consensus by year, market, change, acquisitions. */
function forwardExtras(f, p) {
  const deals = (f.acquisitions || []).map(a => '<div class="req"><b>' + esc([a.name, a.date, a.price].filter(Boolean).join(" · ")) + "</b>" +
    (a.why ? "<p><span class=\"signal-kind\">" + say("why") + "</span>" + esc(a.why) + "</p>" : "") +
    (a.status ? "<p><span class=\"signal-kind\">" + say("what shows so far") + "</span>" + esc(a.status) + "</p>" : "") + "</div>").join("");
  const roadmap = (p.signals || []).filter(s => s.kind === "roadmap");
  return (f.estimates ? section(f.estimates.title || say("Consensus for the coming years"), f.estimates.subtitle || "", dataTable(f.estimates)) : "") +
    ((f.market || []).length ? section(say("Market and demand"), say("what demand for the product rests on"), pointList(f.market)) : "") +
    ((f.transformation || []).length || roadmap.length ? section(say("How the company is changing"), say("new products, new markets, management's roadmap"),
      pointList(f.transformation) + signalCards(roadmap)) : "") +
    (deals ? section(say("Acquisitions"), say("what it bought and why"), '<div class="reqs">' + deals + "</div>") : "");
}

/* -------------------------------------------------------------- sections */

/* Result words in a profile ("beat", "miss", "good", …) to the badge colours. */
const TONE = { beat: "ok", good: "ok", watch: "warn", miss: "bad", bad: "bad" };
const chip = (result) => result ? '<span class="status-badge sm ' + (TONE[result] || "") + '">' + esc(say(result)) + "</span>" : "";

/* The first card of a profile: what the company is, how the last quarter went,
   what the price pays, the balance sheet, what comes next and what changed —
   enough to know the situation without reading further. Every part optional. */
function glanceSection(g) {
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
    simpleBars(t, "q", v => (v >= 0 ? "+" : "") + v.toFixed(0) + "%", {}) +
    '<div class="chart-key"><span><i class="k-bar"></i>' + say("reported") + '</span><span><i class="k-forecast"></i>' + say("guidance") + "</span></div>" +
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

  return '<section class="card co-section co-glance"><div class="co-section-head"><span class="glance-tag">' + say("Situation at a glance") + "</span>" +
      (g.as_of ? '<span class="hint">' + say("as of") + " " + esc(g.as_of) + "</span>" : "") + "</div>" +
    (g.verdict ? '<p class="glance-verdict">' + esc(g.verdict) + "</p>" : "") +
    (g.business ? '<p class="glance-business"><b>' + say("What it sells") + "</b>" + esc(g.business) + "</p>" : "") +
    (quarter ? '<div class="glance-grid one">' + quarter + "</div>" : "") +
    (g.valuation || g.balance ? '<div class="glance-grid">' + facts(say("What the price pays"), g.valuation) + facts(say("Balance sheet and cash"), g.balance) + "</div>" : "") +
    (trend || next ? '<div class="glance-grid">' + trend + next + "</div>" : "") +
    (changes ? '<div class="glance-grid one">' + changes + "</div>" : "") +
    (g.plan ? '<p class="glance-plan"><b>' + say("Plan") + "</b>" + esc(g.plan) + "</p>" : "") +
    "</section>";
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
    '<div class="chart-key gt-key"><span><i class="k-band"></i>' + say("guided range") + '</span><span><i class="k-dot ok"></i>' + say("above the top") +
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

/* The headline layer's result as the value, the other layers as the sub-line:
   "W2 92/100" over "W1 9/9 · W4 17/25 · W3 0.15". Built from the layers, so
   it cannot disagree with the scorecard section below. */
function scorecardTile(s) {
  const layers = s.layers || [];
  const isRatio = l => l.ratio !== undefined;
  const plain = v => lang() === "pl" ? String(num(v)).replace(".", ",") : String(num(v));
  const result = l => l.id + " " + (isRatio(l) ? dec(l.ratio, 2) : plain(l.score) + "/" + plain(l.max));
  const scored = layers.filter(l => !isRatio(l));
  const head = layers.find(l => l.id === s.headline) ||
    scored.slice().sort((a, b) => num(b.max) - num(a.max))[0] || layers[0];
  if (!head) return "";
  const rest = scored.filter(l => l !== head).concat(layers.filter(l => isRatio(l) && l !== head));
  return tile(say("Scorecard"), result(head), rest.map(result).join(" · "), "kpi-soft");
}

/* A hidden assumption shown as a few labelled bars (reported, guided, what the
   outlook needs) — for a profile that has no capacity-times-content story. */
function assumptionBars(a) {
  const bars = a.bars.map(b => ({ label: String(b.label || ""), sub: String(b.sub || ""), value: num(b.value), kind: String(b.kind || "") }));
  const fmt = v => { const s = String(Number(v.toFixed(2))); return (a.prefix || "") + (lang() === "pl" ? s.replace(".", ",") : s) + (a.suffix || ""); };
  const max = niceMax(Math.max(...bars.map(b => b.value), 0) * 1.08);
  const W = 640, L = 150, R = 24, T = 10, rowH = 46, H = T + bars.length * rowH + 34;
  const x = v => L + (W - L - R) * v / max;
  const cls = { reported: "bar", guided: "bar forecast", needed: "g-implied", implied: "g-implied" };
  let svg = '<svg class="chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + esc(a.title) + '">' +
    '<defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" class="hatch-bg"/><line x1="0" y1="0" x2="0" y2="6" class="hatch-line"/></pattern></defs>';
  const bottom = T + bars.length * rowH;
  for (let i = 0; i <= 4; i++) {
    const v = max * i / 4;
    svg += '<line class="grid" x1="' + x(v) + '" x2="' + x(v) + '" y1="' + T + '" y2="' + bottom + '"/><text class="axis" x="' + x(v) + '" y="' + (bottom + 16) + '" text-anchor="middle">' + esc(fmt(v)) + "</text>";
  }
  bars.forEach((b, i) => {
    const y = T + i * rowH + 6;
    svg += '<text class="lbl strong" x="0" y="' + (y + 13) + '">' + esc(b.label) + '</text><text class="lbl" x="0" y="' + (y + 29) + '">' + esc(b.sub) + "</text>" +
      '<rect class="' + (cls[b.kind] || "bar") + '" x="' + x(0) + '" y="' + y + '" width="' + Math.max(0, x(b.value) - x(0)) + '" height="32" rx="4"><title>' + esc(b.label + ": " + fmt(b.value)) + "</title></rect>" +
      '<text class="val" x="' + (x(b.value) + 6) + '" y="' + (y + 21) + '">' + esc(fmt(b.value)) + "</text>";
  });
  svg += '<text class="axis" x="' + L + '" y="' + (H - 2) + '">' + esc(a.unit || "") + "</text></svg>";
  const kinds = new Set(bars.map(b => b.kind));
  const key = '<div class="chart-key">' + (kinds.has("reported") ? '<span><i class="k-bar"></i>' + say("reported") + "</span>" : "") +
    (kinds.has("guided") ? '<span><i class="k-forecast"></i>' + say("guidance") + "</span>" : "") +
    (kinds.has("needed") || kinds.has("implied") ? '<span><i class="k-implied"></i>' + say("what the outlook needs") + "</span>" : "") + "</div>";
  return '<section class="card co-section co-insight">' +
    '<div class="co-section-head"><span class="insight-tag">' + say("Reading between the lines") + '</span><span class="card-title">' + esc(a.title) + "</span></div>" +
    '<div class="insight-body"><div>' + svg + key + '</div><p class="co-lede">' + esc(a.text) + "</p></div>" +
    '<p class="co-source">' + say("Source") + ": " + esc(a.source) + "</p></section>";
}

function assumptionCard(a) {
  if (Array.isArray(a.bars) && a.bars.length) return assumptionBars(a);
  const gw = num(a.gw), perLow = num(a.per_gw_low), perHigh = num(a.per_gw_high), guided = num(a.guided);
  const unit = a.capacity_unit || "units";
  const low = gw * perLow, high = gw * perHigh;
  const coversLow = perHigh ? guided / perHigh : 0, coversHigh = perLow ? guided / perLow : 0;
  const max = niceMax(Math.max(high, guided, 1) * 1.05);
  const W = 640, L = 150, R = 24, x = v => L + (W - L - R) * v / max;
  const pl = lang() === "pl";
  const bnRange = (lo, hi) => pl ? lo + "–" + hi + " mld $" : "$" + lo + "–" + hi + "B";
  const rows = [
    { label: pl ? "Prognoza" : "Guided", sub: a.guided_label || say("company guidance"), from: 0, to: guided, cls: "g-guided", text: bn(guided, 0) },
    { label: gw + " " + unit + (pl ? " × zawartość" : " × content"), sub: bnRange(perLow, perHigh) + (pl ? " na " : " per ") + unit,
      from: low, to: high, cls: "g-implied", text: bnRange(low, high) },
  ];
  let svg = '<svg class="chart" viewBox="0 0 ' + W + ' 150" role="img" aria-label="' +
    (pl ? "Prognoza przychodu wobec mocy opisanej przez zarząd" : "Guided revenue compared with the capacity management described") + '">';
  svg += '<defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" class="hatch-bg"/><line x1="0" y1="0" x2="0" y2="6" class="hatch-line"/></pattern></defs>';
  for (let i = 0; i <= 4; i++) {
    const v = max * i / 4;
    svg += '<line class="grid" x1="' + x(v) + '" x2="' + x(v) + '" y1="10" y2="112"/><text class="axis" x="' + x(v) + '" y="128" text-anchor="middle">' + bn(v, 0) + "</text>";
  }
  rows.forEach((r, i) => {
    const y = 20 + i * 48;
    svg += '<text class="lbl strong" x="0" y="' + (y + 13) + '">' + esc(r.label) + '</text><text class="lbl" x="0" y="' + (y + 29) + '">' + esc(r.sub) + "</text>";
    if (r.from > 0) svg += '<rect class="g-reach" x="' + x(0) + '" y="' + y + '" width="' + (x(r.from) - x(0)) + '" height="32" rx="4"/>';
    svg += '<rect class="' + r.cls + '" x="' + x(r.from) + '" y="' + y + '" width="' + Math.max(0, x(r.to) - x(r.from)) + '" height="32" rx="4"><title>' + esc(r.text) + "</title></rect>";
    const inside = x(r.to) + 6 > W - 70;
    svg += '<text class="val" x="' + (inside ? x(r.to) - 6 : x(r.to) + 6) + '" y="' + (y + 21) + '" text-anchor="' + (inside ? "end" : "start") + '">' + esc(r.text) + "</text>";
  });
  svg += '<text class="axis" x="' + L + '" y="146">' + esc(a.unit) + "</text></svg>";

  // One square per unit of capacity: how many the guidance pays for.
  const count = Math.max(0, Math.min(Math.round(gw), 120));
  let cells = "";
  for (let i = 1; i <= count; i++) {
    const cls = i <= Math.floor(coversLow) ? "on" : i <= Math.ceil(coversHigh) ? "half" : "";
    cells += '<i class="' + cls + '" title="' + esc(unit + " " + i) + '"></i>';
  }
  return '<section class="card co-section co-insight">' +
    '<div class="co-section-head"><span class="insight-tag">' + say("Reading between the lines") + '</span><span class="card-title">' + esc(a.title) + "</span></div>" +
    '<div class="insight-body"><div>' + svg +
      '<div class="gw-strip" style="grid-template-columns:repeat(' + Math.max(count, 1) + ',1fr)" aria-label="' +
        esc(pl ? "Moc (" + unit + ") pokryta prognozą" : "Capacity (" + unit + ") covered by guidance") + '">' + cells + "</div>" +
      '<div class="gw-key"><span><i class="on"></i>' + esc(pl
        ? "pokryte prognozą przy " + perHigh + " mld $/" + unit + " (≈" + Math.floor(coversLow) + " " + unit + ")"
        : "paid for by guidance at $" + perHigh + "B/" + unit + " (≈" + Math.floor(coversLow) + " " + unit + ")") +
      '</span><span><i class="half"></i>' + esc(pl
        ? "przy " + perLow + " mld $/" + unit + " (≈" + Math.round(coversHigh) + " " + unit + ")"
        : "at $" + perLow + "B/" + unit + " (≈" + Math.round(coversHigh) + " " + unit + ")") +
      "</span><span><i></i>" + (pl ? "widoczne dla zarządu, poza prognozą" : "line of sight, not in guidance") + "</span></div></div>" +
    '<p class="co-lede">' + esc(a.text) + "</p></div>" +
    '<p class="co-source">' + say("Source") + ": " + esc(a.source) + "</p></section>";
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

/* One box per condition. Unchecked means not triggered as of the profile
   date; a condition marked "triggered": true in the file shows ticked. */
function invalidationChecklist(rows, asOf) {
  if (!rows.length) return "";
  const hit = rows.filter(r => r.triggered === true).length;
  const summary = lang() === "pl"
    ? (hit ? "Spełnione " + hit + " z " + rows.length + " na dzień " + asOf + "." : "Żaden niespełniony na dzień " + asOf + ".")
    : (hit ? hit + " of " + rows.length + " triggered as of " + asOf + "." : "None triggered as of " + asOf + ".");
  return '<div class="co-subhead">' + say("It stops being true if…") + "</div>" +
    '<ul class="inval-list">' + rows.map(r => {
      const on = r.triggered === true;
      return '<li class="inval-item' + (on ? " triggered" : "") + '">' +
        '<span class="inval-box" role="img" aria-label="' + say(on ? "triggered" : "not triggered") + '">' + (on ? "✓" : "") + "</span>" +
        '<div class="inval-text"><div>' + esc(r.condition) + '</div><div class="hint">' + say("Check") + ": " + esc(r.where) + "</div>" +
          (r.now ? '<div class="inval-now"><b>' + say("Now") + ":</b> " + esc(r.now) + "</div>" : "") + "</div>" +
        '<span class="inval-effect"><span class="hint">' + say("thesis") + "</span> " + statusBadge(r.effect, say(r.effect)) + "</span></li>";
    }).join("") + "</ul>" +
    '<p class="inval-summary">' + esc(summary) + "</p>";
}

function riskCard(r) {
  return '<div class="risk"><div class="risk-metric num">' + esc(r.metric) + '</div><div class="risk-metric-label">' + esc(r.metric_label) +
    "</div><b>" + esc(r.title) + "</b><p>" + esc(r.text) + "</p></div>";
}

/* Questions the facts do not settle: two readings side by side, and what
   would have to be known to decide between them. */
function disputes(list) {
  if (!list.length) return "";
  const reading = (r, tag) => '<div class="reading"><span class="reading-tag">' + tag + "</span><b>" + esc(r && r.label) + "</b><p>" + esc(r && r.text) + "</p></div>";
  return '<div class="co-subhead disputes-head">' + say("Open disputes — two readings of the same facts") + '</div><div class="disputes">' +
    list.map(d => '<div class="dispute"><div class="dispute-q">' + esc(d.question) + "</div>" +
      '<div class="readings">' + reading(d.reading_a, say("Reading A")) + reading(d.reading_b, say("Reading B")) + "</div>" +
      (d.unknown ? '<p class="dispute-unknown"><span>' + say("What is not known") + "</span> " + esc(d.unknown) + "</p>" : "") + "</div>").join("") +
    "</div>";
}

function callCard(c) {
  const quotes = c.quotes || [];
  return section(say("Earnings call") + " — " + c.quarter, say("held") + " " + c.date + " · " + say("what was said, in short"),
    '<div class="call"><ol class="takeaways">' + (c.takeaways || []).map(t => "<li>" + esc(t) + "</li>").join("") + "</ol>" +
    (quotes.length ? '<div class="call-quotes">' + quotes.map(q =>
      '<blockquote class="call-quote">“' + esc(q.text) + '”<cite>' + esc(q.who) + "</cite></blockquote>").join("") + "</div>" : "") +
    "</div>" + (c.source ? '<p class="co-source">' + say("Source") + ": " + esc(c.source) + "</p>" : ""));
}

/* ---------------------------------------------------------------- charts */
function niceMax(v) {
  if (!(v > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  // Every step divides by four cleanly, so the gridlines land on round numbers.
  for (const m of [1, 1.2, 1.6, 2, 2.4, 3.2, 4, 4.8, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

function quarterlyChart(c) {
  const pts = (c.points || []).map(p => ({ q: String(p.q || ""), rev: num(p.rev), gm: numOrNull(p.gm),
                                           guidance: p.guidance === true, computed: p.computed === true }));
  if (!pts.length) return "";
  const W = 1120, H = 300, L = 52, R = 44, T = 26, B = 46;
  const ymax = niceMax(Math.max(...pts.map(p => p.rev)) * 1.08);
  const gms = pts.map(p => p.gm).filter(v => v !== null);
  const gmin = gms.length ? Math.floor(Math.min(...gms) / 5) * 5 - 5 : 0;
  const gmax = gms.length ? Math.ceil(Math.max(...gms) / 5) * 5 + 5 : 100;
  const step = (W - L - R) / pts.length, bw = step * 0.62;
  const y = v => T + (H - T - B) * (1 - v / ymax);
  const yMargin = v => T + (H - T - B) * (1 - (v - gmin) / (gmax - gmin));
  let s = '<svg class="chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + esc(c.title) + '">';
  for (let i = 0; i <= 4; i++) {
    const v = ymax * i / 4;
    s += '<line class="grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v) + '" y2="' + y(v) + '"/>' +
      '<text class="axis" x="' + (L - 8) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + billions(v, 0) + "</text>";
    const g = gmin + (gmax - gmin) * i / 4;
    s += '<text class="axis gm" x="' + (W - R + 8) + '" y="' + (yMargin(g) + 4) + '">' + g.toFixed(0) + "%</text>";
  }
  let line = "", shownYear = "";
  pts.forEach((p, i) => {
    const cx = L + step * i + step / 2, x0 = cx - bw / 2;
    const cls = p.guidance ? "bar forecast" : p.computed ? "bar computed" : "bar";
    const tip = p.q + ": " + billions(p.rev) + (p.gm !== null ? " · " + say("gross margin") + " " + dec(p.gm, 1) + "%" : "") +
      (p.guidance ? " · " + say("company guidance") : p.computed ? " · " + say("computed: year minus three quarters") : "");
    s += '<rect class="' + cls + '" x="' + x0 + '" y="' + y(p.rev) + '" width="' + bw + '" height="' + (y(0) - y(p.rev)) + '" rx="3"><title>' + esc(tip) + "</title></rect>";
    // The last two bars get their figure: above a guidance bar (it has no dot
    // to collide with), inside a reported one (the margin line runs above it).
    if (i >= pts.length - 2) s += p.guidance
      ? '<text class="val" x="' + cx + '" y="' + (y(p.rev) - 7) + '" text-anchor="middle">' + billions(p.rev) + " " + say("guidance") + "</text>"
      : '<text class="inbar" x="' + cx + '" y="' + (y(p.rev) + 18) + '" text-anchor="middle">' + billions(p.rev) + "</text>";
    const [q, year] = p.q.split(" ");
    s += '<text class="axis" x="' + cx + '" y="' + (H - B + 16) + '" text-anchor="middle">' + esc(q) + "</text>";
    if (year !== shownYear) { shownYear = year; s += '<text class="axis strong" x="' + x0 + '" y="' + (H - B + 32) + '">' + esc(year) + "</text>"; }
    if (p.gm !== null) {
      line += (line && pts[i - 1] && pts[i - 1].gm !== null ? " L" : " M") + cx.toFixed(1) + " " + yMargin(p.gm).toFixed(1);
    }
  });
  s += '<path class="gm-line" d="' + line.trim() + '"/>';
  pts.forEach((p, i) => {
    if (p.gm === null) return;
    const cx = L + step * i + step / 2;
    s += '<circle class="gm-dot" cx="' + cx + '" cy="' + yMargin(p.gm) + '" r="3.5"><title>' + esc(p.q + ": " + say("gross margin") + " " + dec(p.gm, 1) + "%") + "</title></circle>";
  });
  s += "</svg>" +
    '<div class="chart-key"><span><i class="k-bar"></i>' + say("revenue") + '</span><span><i class="k-computed"></i>' + say("computed Q4") + "</span>" +
    '<span><i class="k-forecast"></i>' + say("guidance") + '</span><span><i class="k-line"></i>' + say("gross margin, right axis") + "</span></div>";
  return s;
}

function segmentsChart(c) {
  const series = (c.series || []).map(String);
  const pts = (c.points || []).map(p => ({ period: String(p.period || ""), values: (p.values || []).map(num) }));
  if (!pts.length) return "";
  const W = 520, L = 62, R = 16, rowH = 38, gap = 22, T = 10;
  const totals = pts.map(p => p.values.reduce((a, b) => a + b, 0));
  const max = niceMax(Math.max(...totals));
  const x = v => L + (W - L - R) * v / max;
  const H = T + pts.length * (rowH + gap) + 16;
  const tones = ["seg-a", "seg-b", "seg-c"];
  let s = '<svg class="chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + esc(c.title) + '">';
  pts.forEach((p, i) => {
    const y0 = T + i * (rowH + gap);
    let acc = 0;
    s += '<text class="lbl strong" x="0" y="' + (y0 + rowH / 2 + 4) + '">' + esc(p.period) + "</text>";
    p.values.forEach((v, j) => {
      const w = x(acc + v) - x(acc);
      s += '<rect class="' + (tones[j] || "") + '" x="' + x(acc) + '" y="' + y0 + '" width="' + w + '" height="' + rowH + '"><title>' +
        esc((series[j] || "") + ", " + p.period + ": " + billions(v)) + "</title></rect>";
      if (w > 56) s += '<text class="inbar" x="' + (x(acc) + 8) + '" y="' + (y0 + rowH / 2 + 4) + '">' + billions(v) + "</text>";
      acc += v;
    });
    s += '<text class="val" x="' + (x(acc) + 6) + '" y="' + (y0 + rowH / 2 + 4) + '">' + billions(acc) + "</text>";
  });
  s += "</svg>";
  s += '<div class="chart-key">' + series.map((n, j) => '<span><i class="k-' + (tones[j] || "") + '"></i>' + esc(n) + "</span>").join("") + "</div>";
  return s;
}

function annualChart(c) {
  const pts = (c.points || []).map(p => ({ year: String(p.year || ""), value: num(p.value), forecast: p.forecast === true,
                                           low: numOrNull(p.low), high: numOrNull(p.high) }));
  if (!pts.length) return "";
  const forecastLabel = String(c.forecast_label || "consensus");
  const W = 520, H = 250, L = 44, R = 12, T = 22, B = 30;
  const ymax = niceMax(Math.max(...pts.map(p => p.high || p.value)) * 1.05);
  const step = (W - L - R) / pts.length, bw = step * 0.6;
  const y = v => T + (H - T - B) * (1 - v / ymax);
  let s = '<svg class="chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + esc(c.title) + '">';
  for (let i = 0; i <= 4; i++) {
    const v = ymax * i / 4;
    s += '<line class="grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v) + '" y2="' + y(v) + '"/><text class="axis" x="' + (L - 8) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + bn(v, 0) + "</text>";
  }
  pts.forEach((p, i) => {
    const cx = L + step * i + step / 2, x0 = cx - bw / 2;
    const range = p.low !== null && p.high !== null;
    s += '<rect class="' + (p.forecast ? "bar forecast" : "bar") + '" x="' + x0 + '" y="' + y(p.value) + '" width="' + bw + '" height="' + (y(0) - y(p.value)) + '" rx="3"><title>' +
      esc(p.year + ": " + bn(p.value, 2) + (p.forecast ? " (" + forecastLabel + ")" : "") +
        (range ? " · " + say("range") + " " + bn(p.low, 1) + "–" + bn(p.high, 1) : "")) + "</title></rect>";
    if (range) {
      s += '<line class="whisker" x1="' + cx + '" x2="' + cx + '" y1="' + y(p.high) + '" y2="' + y(p.low) + '"/>' +
        '<line class="whisker" x1="' + (cx - 7) + '" x2="' + (cx + 7) + '" y1="' + y(p.high) + '" y2="' + y(p.high) + '"/>' +
        '<line class="whisker" x1="' + (cx - 7) + '" x2="' + (cx + 7) + '" y1="' + y(p.low) + '" y2="' + y(p.low) + '"/>';
    }
    s += '<text class="val" x="' + cx + '" y="' + (y(range ? p.high : p.value) - 6) + '" text-anchor="middle">' + p.value.toFixed(0) + "</text>" +
      '<text class="axis" x="' + cx + '" y="' + (H - B + 17) + '" text-anchor="middle">' + esc(p.year) + "</text>";
  });
  return s + "</svg>" + '<div class="chart-key"><span><i class="k-bar"></i>' + say("reported") + '</span><span><i class="k-forecast"></i>' + esc(forecastLabel) + "</span>" +
    (pts.some(p => p.low !== null && p.high !== null) ? '<span><i class="k-whisker"></i>' + say("low–high forecast") + "</span>" : "") + "</div>";
}

function simpleBars(c, key, label, opts) {
  const pts = (c.points || []).map(p => ({ name: String(p[key] === undefined ? "" : p[key]), value: num(p.value), forecast: p.forecast === true }));
  if (!pts.length) return "";
  const W = 520, H = 220, L = 12, R = 12, T = 24, B = 30;
  const ymax = niceMax(Math.max(...pts.map(p => p.value), 0) * 1.05);
  const step = (W - L - R) / pts.length, bw = Math.min(step * 0.6, 70);
  const minV = Math.min(...pts.map(p => p.value));
  // A negative quarter (-8% q/q) hangs below the zero line. The scale reserves
  // its depth plus room for its figure, so the bar and the label stay inside
  // the plot and never meet the category names underneath.
  const below = minV < 0 ? -minV : 0, labelRoom = below ? 18 : 0;
  const ppu = (H - T - B - labelRoom) / (ymax + below);
  const y0 = T + ppu * ymax;
  const y = v => y0 - ppu * v;
  let s = '<svg class="chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + esc(c.title) + '">';
  s += '<line class="grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y0 + '" y2="' + y0 + '"/>';
  pts.forEach((p, i) => {
    const cx = L + step * i + step / 2;
    let cls = "bar" + (opts.tone ? " " + opts.tone : "") + (p.forecast ? " forecast" : "");
    if (opts.highlightLast && i === pts.length - 1) cls += " hl";
    if (opts.dip && p.value === minV) cls += " dip";
    const top = p.value >= 0 ? y(p.value) : y0, h = Math.abs(y(p.value) - y0);
    const valY = p.value >= 0 ? y(p.value) - 6 : y(p.value) + 14;
    s += '<rect class="' + cls + '" x="' + (cx - bw / 2) + '" y="' + top + '" width="' + bw + '" height="' + h + '" rx="3"><title>' +
      esc(p.name + ": " + label(p.value)) + "</title></rect>" +
      '<text class="val" x="' + cx + '" y="' + valY + '" text-anchor="middle">' + esc(label(p.value)) + "</text>" +
      '<text class="axis" x="' + cx + '" y="' + (H - B + 17) + '" text-anchor="middle">' + esc(p.name) + "</text>";
  });
  return s + "</svg>";
}

/* ------------------------------------------------------------ transcript */

/* Which quarters are saved, which were checked and had nothing, which to
   offer. Normalised so a missing list never breaks the view. */
async function fetchOverview(ticker) {
  try {
    const o = await api("/api/transcript?ticker=" + encodeURIComponent(ticker));
    return Object.assign({}, o, { cached: o.cached || [], missed: o.missed || {}, quarters: o.quarters || [] });
  } catch (e) {
    return null;
  }
}

function renderTranscript() {
  const box = $("co-transcript");
  if (!box) return;
  const t = TRANSCRIPT, overview = t.overview;
  let head = '<div class="co-section-head"><span class="card-title">Earnings-call transcript</span>' +
    '<span class="hint">fetched on request from Alpha Vantage · kept only on this computer</span></div>';
  if (!overview) { box.innerHTML = head + '<p class="hint">Loading…</p>'; return; }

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
  box.innerHTML = head + controls + keyForm + error + reader;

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
      const again = $("tr-search"); again.focus(); again.setSelectionRange(at, at);
    });
  }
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
  if (COMPANY === ticker) renderTranscript();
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
