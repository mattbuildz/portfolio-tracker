"use strict";

/* News and events: the Events screen, the "Important for your companies" card
   on the Overview and the News card on a company page. The server (app/news.py)
   collects headlines when you press Refresh news and sorts them when you press
   Sort with Claude; nothing here runs on a timer and every figure shown is read
   from /api/news.

   Loaded after app.js (TABS, showTab, SERVER, api, $) and company.js
   (COMPANY, openCompany, esc). company.js calls renderNews() when it draws a
   company's Overview. The pure helpers at the top have no DOM; scripts/test_news.js
   runs them under node. */

const NEWS_CATEGORIES = {
  RESULTS: "Results", RATING: "Rating", DEAL: "Deal", POSITION: "Position", REGULATION: "Regulation",
  OPERATIONS: "Operations", OTHER_FACT: "Other fact",
  NOT_ABOUT_COMPANY: "Not about the company", NO_FACT: "No new fact", PRICE_MOVE: "Price move",
};
const NEWS_SOURCES = { finnhub: "Finnhub", google: "Google News", sec: "SEC filings" };

/* ---------- pure helpers ---------- */
const nwEsc = (s) => String(s === null || s === undefined ? "" : s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function newsCategory(code) { return NEWS_CATEGORIES[code] || (code ? String(code) : "—"); }

/* "17 Dec, 09:21" in the reader's time; the year only when it is not this one. */
function newsWhen(iso, now) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const ref = now ? new Date(now) : new Date();
  const day = d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const year = d.getFullYear() !== ref.getFullYear() ? " " + d.getFullYear() : "";
  return day + year + ", " + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
}

function newsAgo(iso, now) {
  if (!iso) return "never";
  const mins = Math.round(((now ? new Date(now) : new Date()).getTime() - new Date(iso).getTime()) / 60000);
  if (!(mins >= 0)) return "just now";
  if (mins < 1) return "just now";
  if (mins < 60) return mins + " min ago";
  if (mins < 1440) return Math.round(mins / 60) + " h ago";
  const days = Math.round(mins / 1440);
  return days + (days === 1 ? " day ago" : " days ago");
}

/* An address that may be put in a link: http or https, nothing else. */
function newsSafeUrl(url) { return /^https?:\/\//i.test(String(url || "")) ? String(url) : ""; }

/* One line per source for the status strip: did it work, how many items,
   which companies it missed, what it said. */
function newsSourceStates(sources, hasKey) {
  return Object.keys(NEWS_SOURCES).map((name) => {
    const s = (sources || {})[name];
    const label = NEWS_SOURCES[name];
    if (name === "finnhub" && hasKey === false) return { name, label, state: "off", text: "needs FINNHUB_API_KEY in the environment" };
    if (!s) return { name, label, state: "never", text: "not fetched yet" };
    const missed = (s.failed || []).length;
    if (!s.ok) return { name, label, state: "failed", text: s.error || "failed" };
    if (missed) return { name, label, state: "partial", text: s.count + " items; none for " + s.failed.join(", ") + (s.error ? " (" + s.error + ")" : "") };
    return { name, label, state: "ok", text: s.count + " items" };
  });
}

function newsCountsLine(c) {
  c = c || {};
  const parts = [(c.important || 0) + " important", (c.skipped || 0) + " skipped"];
  if (c.pending) parts.push(c.pending + " not sorted yet");
  return parts.join(", ");
}

function newsParagraphs(text) {
  return String(text || "").split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
}

/* What the empty list should say. */
function newsEmptyText(counts, view) {
  const c = counts || {};
  const total = (c.important || 0) + (c.skipped || 0) + (c.pending || 0);
  if (!total) return "No news yet. Press Refresh news.";
  if (view === "important" && c.pending && !c.important && !c.skipped) return c.pending + " headlines are waiting. Press Sort with Claude.";
  if (view === "important") return "Nothing important in the sorted headlines.";
  if (view === "skipped") return "Nothing has been skipped.";
  return "Everything has been sorted.";
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { newsCategory, newsWhen, newsAgo, newsSafeUrl, newsSourceStates, newsCountsLine, newsParagraphs, newsEmptyText, nwEsc };
}

/* ---------- the screens ---------- */
if (typeof document !== "undefined" && document.getElementById("panel-events")) (function () {
  const NEWS = {
    view: "important",     // important | skipped | pending
    ticker: "",
    data: null,            // the last /api/news answer for the Events table
    selected: null,        // id of the row in the detail panel
    article: null,         // {id, state: "loading" | "done", doc}
    busy: "",              // "refresh" | "sort"
    stop: false,           // Stop was pressed during a sort: finish the batch in hand, then quit
    note: null,            // {kind: "ok" | "bad" | "info", text}
    error: "",
    chosen: false,         // the view was picked by the app or the user: do not switch it again
  };
  let overview = null;     // {items, counts} for the Overview card
  const byTicker = new Map();
  let scopeStamp = "";
  const coMode = { value: "important" };

  TABS.push("events");
  $("tab-events").addEventListener("click", () => showTab("events"));
  const panel = $("panel-events");
  new MutationObserver(() => { if (!panel.hidden) onShow(); }).observe(panel, { attributes: true, attributeFilter: ["hidden"] });

  const decisionOf = (view) => view === "skipped" ? "skipped" : view === "pending" ? "pending" : "important";
  const url = (params) => "/api/news?" + Object.entries(params).filter(([, v]) => v !== "" && v !== undefined)
    .map(([k, v]) => encodeURIComponent(k) + "=" + encodeURIComponent(v)).join("&");

  function invalidate() { byTicker.clear(); overview = null; }

  /* ---- Events screen ---- */
  async function load() {
    try {
      NEWS.data = await api(url({ ticker: NEWS.ticker, decision: decisionOf(NEWS.view), limit: 300 }));
      NEWS.error = "";
      const c = NEWS.data.counts;
      if (!NEWS.chosen) {
        NEWS.chosen = true;
        if (!c.important && c.pending && NEWS.view === "important") { NEWS.view = "pending"; return load(); }
      }
      const rows = NEWS.data.items;
      if (!rows.some((r) => r.id === NEWS.selected)) { NEWS.selected = rows.length ? rows[0].id : null; NEWS.article = null; }
    } catch (err) {
      NEWS.error = err.message || "The news could not be loaded.";
    }
    renderEvents();
  }

  function onShow() { load(); }

  function sourceStrip(d) {
    return newsSourceStates(d.sources, d.has_finnhub_key).map((s) =>
      '<span class="nw-src-chip ' + s.state + '" title="' + nwEsc(s.label + ": " + s.text) + '"><i></i>' + nwEsc(s.label) +
      ' <span>' + nwEsc(s.text) + "</span></span>").join("");
  }

  function dots(n) {
    return '<span class="nw-dots" title="Importance ' + n + ' of 3" aria-label="Importance ' + n + ' of 3">' +
      [1, 2, 3].map((i) => '<i class="' + (i <= n ? "on" : "") + '"></i>').join("") + "</span>";
  }

  function rowHtml(r) {
    const kept = r.decision === "KEEP", sorted = !!r.decision;
    return '<tr class="nw-row' + (r.decision === "REJECT" ? " skipped" : "") + (r.id === NEWS.selected ? " on" : "") +
      '" data-id="' + nwEsc(r.id) + '" tabindex="0">' +
      '<td class="tkr nw-t">' + nwEsc(r.ticker) + "</td>" +
      '<td class="nw-h">' + nwEsc(r.headline) + "</td>" +
      '<td class="nw-s">' + nwEsc(r.source || "") + "</td>" +
      '<td class="nw-d num">' + nwEsc(newsWhen(r.published)) + "</td>" +
      "<td>" + (sorted ? '<span class="nw-tag">' + nwEsc(newsCategory(r.category)) + "</span>" : '<span class="nw-none">—</span>') + "</td>" +
      "<td>" + (kept ? dots(r.importance || 1) : '<span class="nw-none">—</span>') + "</td>" +
      '<td class="nw-why">' + (sorted ? nwEsc(r.reason || "") : "") + "</td></tr>";
  }

  function detailHtml(r) {
    if (!r) return '<p class="nw-empty">Pick a headline to see why it was kept or skipped.</p>';
    const kept = r.decision === "KEEP", sorted = !!r.decision;
    const link = newsSafeUrl(r.url);
    const meta = [r.source, r.host && r.host !== r.source ? r.host : "", newsWhen(r.published)].filter(Boolean).join(" · ");
    const art = NEWS.article && NEWS.article.id === r.id ? NEWS.article : null;
    return '<div class="nw-chips"><span class="nw-tag tk">' + nwEsc(r.ticker) + "</span>" +
        (sorted ? '<span class="nw-tag">' + nwEsc(newsCategory(r.category)) + "</span>" : '<span class="nw-tag">not sorted</span>') +
        (kept ? '<span class="nw-tag imp">' + dots(r.importance || 1) + " importance</span>" : "") + "</div>" +
      '<h3 class="nw-dh">' + nwEsc(r.headline) + "</h3>" +
      '<div class="nw-meta">' + nwEsc(meta) + "</div>" +
      (sorted ? '<div class="nw-lab">' + (kept ? "Why it matters" : "Why it was skipped") + "</div><p>" + nwEsc(r.reason || "no reason given") + "</p>"
              : '<p class="nw-empty">Not sorted yet. Press Sort with Claude.</p>') +
      (r.summary ? '<div class="nw-lab">Summary from the source</div><p class="nw-sum">' + nwEsc(r.summary) + "</p>" : "") +
      '<div class="nw-actions">' +
        (link ? '<a class="btn" href="' + nwEsc(link) + '" target="_blank" rel="noopener noreferrer">Open source ↗</a>' : "") +
        '<button type="button" class="btn btn-primary" data-act="read"' + (art && art.state === "loading" ? " disabled" : "") + ">" +
          (art && art.state === "loading" ? "Fetching…" : "Read the article") + "</button></div>" +
      articleHtml(art);
  }

  function articleHtml(art) {
    if (!art || art.state === "loading") return art ? '<p class="nw-empty">Fetching the page…</p>' : "";
    const d = art.doc;
    if (!d.ok) return '<div class="nw-art bad"><b>Could not read it here.</b> ' + nwEsc(d.message || "The page could not be read.") + "</div>";
    return '<div class="nw-art"><div class="nw-lab">Article text' + (d.host ? " · " + nwEsc(d.host) : "") + "</div>" +
      newsParagraphs(d.text).map((p) => "<p>" + nwEsc(p) + "</p>").join("") +
      (d.truncated ? '<p class="nw-empty">The text is cut here. Open the source for the rest.</p>' : "") + "</div>";
  }

  function renderEvents() {
    const d = NEWS.data;
    if (!d) {
      panel.innerHTML = '<section class="card nw-card"><p class="nw-empty">' + nwEsc(NEWS.error || "Loading the news…") + "</p></section>";
      return;
    }
    const sel = d.items.find((r) => r.id === NEWS.selected) || null;
    const tickers = d.tickers || [];
    const c = d.counts;
    const seg = (v, label, n) => '<button type="button" data-view="' + v + '" aria-pressed="' + (NEWS.view === v) + '">' + label +
      ' <span class="num">' + n + "</span></button>";
    const note = NEWS.error ? { kind: "bad", text: NEWS.error } : NEWS.note;
    panel.innerHTML =
      '<section class="card nw-card nw-top">' +
        '<div class="nw-head"><div><h2 class="nw-title">News and events</h2><div class="nw-sub" id="nw-sub">' + nwEsc(newsCountsLine(c)) + "</div></div>" +
          '<div class="nw-controls">' +
            '<select class="period-select" id="nw-ticker" aria-label="Company">' +
              '<option value="">All companies</option>' + tickers.map((t) => '<option value="' + nwEsc(t) + '"' + (t === NEWS.ticker ? " selected" : "") + ">" + nwEsc(t) + "</option>").join("") + "</select>" +
            '<span class="nw-seg" role="group" aria-label="Show">' + seg("important", "Important", c.important) + seg("skipped", "Skipped", c.skipped) + seg("pending", "Not sorted", c.pending) + "</span>" +
            '<button type="button" class="btn" data-act="refresh"' + (NEWS.busy ? " disabled" : "") + ">" + (NEWS.busy === "refresh" ? "Refreshing…" : "Refresh news") + "</button>" +
            '<button type="button" class="btn btn-primary" data-act="sort"' + ((NEWS.busy && NEWS.busy !== "sort") || (NEWS.busy !== "sort" && !c.pending) || NEWS.stop ? " disabled" : "") +
              ' title="Claude reads the titles and summaries only, on your subscription. It keeps going, batch after batch, until everything is sorted or you press Stop.">' +
              (NEWS.busy === "sort" ? (NEWS.stop ? "Stopping…" : "Stop sorting" + (c.pending ? " (" + c.pending + " left)" : "")) : "Sort with Claude" + (c.pending ? " (" + c.pending + ")" : "")) + "</button>" +
          "</div></div>" +
        '<div class="nw-status"><span class="nw-last">Refreshed ' + nwEsc(newsAgo(d.fetched_at)) + "</span>" + sourceStrip(d) + "</div>" +
        (note ? '<div class="nw-note ' + nwEsc(note.kind) + '" role="status">' + nwEsc(note.text) + "</div>" : "") +
      "</section>" +
      '<div class="nw-grid"><section class="card nw-card nw-list"><div class="table-scroll"><table class="nw-table"><thead><tr>' +
        "<th>Company</th><th>Headline</th><th>Source</th><th>Date</th><th>Category</th><th>Importance</th><th class=\"nw-why\">Reason</th></tr></thead><tbody>" +
        d.items.map(rowHtml).join("") + "</tbody></table></div>" +
        (d.items.length ? "" : '<p class="nw-empty">' + nwEsc(newsEmptyText(c, NEWS.view)) + "</p>") + "</section>" +
      '<aside class="card nw-card nw-detail" aria-live="polite">' + detailHtml(sel) + "</aside></div>";
  }

  panel.addEventListener("click", (e) => {
    const view = e.target.closest("[data-view]");
    if (view) { NEWS.view = view.dataset.view; NEWS.chosen = true; return load(); }
    const act = e.target.closest("[data-act]");
    if (act) return act.dataset.act === "refresh" ? refresh() : act.dataset.act === "sort" ? sort() : read();
    const row = e.target.closest("tr[data-id]");
    if (row) { NEWS.selected = row.dataset.id; NEWS.article = null; renderEvents(); }
  });
  panel.addEventListener("keydown", (e) => {
    const row = e.target.closest && e.target.closest("tr[data-id]");
    if (row && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); NEWS.selected = row.dataset.id; NEWS.article = null; renderEvents(); }
  });
  panel.addEventListener("change", (e) => {
    if (e.target.id === "nw-ticker") { NEWS.ticker = e.target.value; load(); }
  });

  async function refresh() {
    NEWS.busy = "refresh";
    NEWS.note = { kind: "info", text: "Fetching headlines from Finnhub, Google News and the SEC. This can take up to a minute." };
    renderEvents();
    try {
      const r = await api("/api/news/refresh", {});
      NEWS.note = { kind: "ok", text: r.added ? r.added + " new headline" + (r.added === 1 ? "" : "s") + "." : "Nothing new since the last refresh." };
    } catch (err) {
      NEWS.note = { kind: "bad", text: err.message || "The refresh failed." };
    }
    NEWS.busy = "";
    invalidate();
    await load();
    loadOverview();
  }

  /* One press sorts the whole queue: the server takes up to 120 headlines per call, so this
     asks again until nothing is left, it stops making progress, an error comes back, or
     you press Stop (which finishes the batch in hand first). */
  async function sort() {
    if (NEWS.busy === "sort") { NEWS.stop = true; renderEvents(); return; }
    NEWS.busy = "sort"; NEWS.stop = false;
    let total = 0, missed = 0, left = null, failure = null;
    try {
      for (let round = 1; round <= 40 && !NEWS.stop; round++) {
        NEWS.note = { kind: "info", text: "Claude is sorting" + (total ? " (" + total + " done so far)" : "") + ". You can keep reading; Stop ends it after the current batch." };
        renderEvents();
        const r = await api("/api/news/classify", {});
        total += r.classified; missed += r.missed || 0; left = r.pending;
        if (r.error) { failure = r.error; break; }
        invalidate();
        await load();                       // the table and counts fill in as each round finishes
        if (!r.pending || !r.classified) break;
      }
    } catch (err) {
      failure = err.message || "Sorting failed.";       // e.g. "run `claude auth login`"
    }
    const bits = [total + " sorted"];
    if (missed) bits.push(missed + " skipped by the model, they will be asked again");
    if (left) bits.push(left + " still waiting");
    const stopped = NEWS.stop;
    NEWS.note = failure ? { kind: "bad", text: bits.join(", ") + ". Stopped: " + failure }
      : { kind: "ok", text: bits.join(", ") + (stopped ? ". Stopped by you." : ".") };
    if (!failure && NEWS.view === "pending" && !left) NEWS.view = "important";
    NEWS.busy = ""; NEWS.stop = false;
    invalidate();
    await load();
    loadOverview();
  }

  async function read() {
    const id = NEWS.selected;
    if (!id) return;
    NEWS.article = { id, state: "loading" };
    renderEvents();
    let doc;
    try { doc = await api("/api/news/article?id=" + encodeURIComponent(id)); }
    catch (err) { doc = { ok: false, message: err.message || "The page could not be fetched." }; }
    if (NEWS.selected !== id) return;
    NEWS.article = { id, state: "done", doc };
    renderEvents();
  }

  /* Open the Events screen on a company, optionally on one headline. */
  function openEvents(opts) {
    NEWS.ticker = (opts && opts.ticker) || "";
    if (opts && opts.view) NEWS.view = opts.view;
    NEWS.chosen = true;
    if (opts && opts.id) { NEWS.selected = opts.id; NEWS.article = null; }
    showTab("events");
    window.scrollTo({ top: 0, behavior: "auto" });
  }
  window.openEvents = openEvents;

  /* ---- the Overview card ---- */
  function itemLine(r, extra) {
    return '<button type="button" class="nw-item" data-open="' + nwEsc(r.id) + '" data-t="' + nwEsc(r.ticker) + '">' +
      '<span class="nw-item-meta"><b class="tkr">' + (extra === "co" ? "" : nwEsc(r.ticker)) + "</b>" +
      nwEsc((extra === "co" ? "" : " · ") + newsWhen(r.published) + (r.source ? " · " + r.source : "")) + "</span>" +
      '<span class="nw-item-h">' + nwEsc(r.headline) + "</span>" +
      '<span class="nw-chips">' + (r.category ? '<span class="nw-tag">' + nwEsc(newsCategory(r.category)) + "</span>" : "") +
      (r.decision === "KEEP" ? dots(r.importance || 1) : "") + "</span></button>";
  }

  function drawOverview() {
    const box = $("ov-news");
    if (!box) return;
    const o = overview;
    let body;
    if (!o) body = '<p class="nw-empty">Loading…</p>';
    else if (o.error) body = '<p class="nw-empty">' + nwEsc(o.error) + "</p>";
    else if (!o.items.length) body = '<p class="nw-empty">' + nwEsc(newsEmptyText(o.counts, "important")) +
      ' <button type="button" class="linklike" data-go="1">Open Events</button></p>';
    else body = '<div class="nw-list-compact">' + o.items.map((r) => itemLine(r)).join("") + "</div>";
    box.innerHTML = '<div class="card-head"><span class="card-title" id="ov-news-label">Important for your companies</span>' +
      '<span class="hint">' + (o && o.counts ? nwEsc(newsCountsLine(o.counts)) : "") + "</span>" +
      '<button type="button" class="btn" data-go="1">All events</button></div>' + body;
  }

  async function loadOverview() {
    if (!$("ov-news")) return;
    drawOverview();
    try {
      const d = await api(url({ decision: "important", limit: 6 }));
      overview = { items: d.items, counts: d.counts };
    } catch (err) {
      overview = { items: [], counts: null, error: "The news is not available right now." };
    }
    drawOverview();
  }

  $("ov-news").addEventListener("click", (e) => {
    const item = e.target.closest("[data-open]");
    if (item) return openEvents({ ticker: "", id: item.dataset.open, view: "important" });
    if (e.target.closest("[data-go]")) openEvents({});
  });

  /* ---- the News card on a company page ---- */
  window.renderNews = async function renderNews() {
    const box = $("co-news");
    if (!box || !COMPANY) return;
    const ticker = COMPANY;
    if (!byTicker.has(ticker)) {
      box.innerHTML = '<div class="card-head"><span class="card-title">News</span></div><p class="nw-empty">Loading…</p>';
      try { byTicker.set(ticker, await api(url({ ticker, limit: 60 }))); }
      catch (err) { byTicker.set(ticker, { error: true }); setTimeout(() => byTicker.delete(ticker), 30000); }
    }
    if (COMPANY === ticker && $("co-news") === box) drawCompanyNews(box, ticker);
  };

  function drawCompanyNews(box, ticker) {
    const d = byTicker.get(ticker);
    const head = (c) => '<div class="card-head"><span class="card-title">News</span>' +
      (c ? '<span class="nw-seg" role="group" aria-label="Show"><button type="button" data-co="important" aria-pressed="' + (coMode.value === "important") +
        '">Important</button><button type="button" data-co="all" aria-pressed="' + (coMode.value === "all") + '">All</button></span>' : "") + "</div>";
    if (d.error || !d.items) { box.innerHTML = head(false) + '<p class="nw-empty">The news is not available right now.</p>'; return; }
    const important = d.items.filter((r) => r.decision === "KEEP");
    const rows = (coMode.value === "important" ? important : d.items.filter((r) => r.decision !== "REJECT")).slice(0, 8);
    const none = !d.items.length ? "No news for " + ticker + " yet. Press Refresh news in Events."
      : coMode.value === "important" && !important.length
        ? (d.counts.pending ? d.counts.pending + " headlines are waiting to be sorted. Press Sort with Claude in Events." : "Nothing important in the sorted headlines.")
        : "Nothing to show.";
    box.innerHTML = head(true) + (rows.length ? '<div class="nw-list-compact">' + rows.map((r) => itemLine(r, "co")).join("") + "</div>"
        : '<p class="nw-empty">' + nwEsc(none) + "</p>") +
      '<div class="nw-foot"><button type="button" class="linklike" data-all="1">Open all ' + nwEsc(ticker) + " news in Events</button></div>";
  }

  $("panel-company").addEventListener("click", (e) => {
    const box = e.target.closest("#co-news");
    if (!box) return;
    const mode = e.target.closest("[data-co]");
    if (mode) { coMode.value = mode.dataset.co; return drawCompanyNews(box, COMPANY); }
    const item = e.target.closest("[data-open]");
    if (item) return openEvents({ ticker: COMPANY, id: item.dataset.open, view: "important" });
    if (e.target.closest("[data-all]")) openEvents({ ticker: COMPANY, view: "important" });
  });

  /* ---- keeping the cards in step with the portfolio ---- */
  function sync() {
    if (typeof SERVER === "undefined" || !SERVER) return;
    const stamp = [SERVER.active, (SERVER.holdings || []).map((h) => h.ticker).join(","),
      ((SERVER.research && SERVER.research.companies) || []).map((c) => c.ticker + (c.hidden ? "-" : "")).join(",")].join("|");
    if (stamp === scopeStamp) return;
    scopeStamp = stamp;
    invalidate();
    loadOverview();
    if (!panel.hidden) load();
  }
  if (typeof render === "function") {
    const baseRender = render;
    render = function (opts) { baseRender(opts); sync(); };   // app.js calls it after every state change
  }
  sync();
})();
