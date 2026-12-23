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
const NEWS_SOURCES = { finnhub: "Finnhub", sec: "SEC filings" };   // Google News is off (news.py: REFRESH_SOURCES)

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

/* ---- the weekly routine: weigh, analyze, report ---- */
const NEWS_LEVELS = { high: "High", medium: "Medium", low: "Low" };
/* The two scores of an event as small badges: "Business: high", "Thesis: medium" or "Thesis: none" (no profile). */
function newsLevelBadges(e) {
  e = e || {};
  const one = (label, v) => ({ label, level: NEWS_LEVELS[v] ? v : "", text: NEWS_LEVELS[v] ? label + ": " + v : label + ": none" });
  return [one("Business", e.business), one("Thesis", e.thesis)];
}

const NEWS_VERDICTS = { thesis_stronger: ["Thesis stronger", "pos"], unchanged: ["Unchanged", "flat"], weaker: ["Thesis weaker", "neg"], unclear: ["Unclear", "unk"] };
function newsVerdict(v) { const x = NEWS_VERDICTS[v] || NEWS_VERDICTS.unclear; return { label: x[0], tone: x[1] }; }
const NEWS_EFFECTS = { positive: ["Positive", "pos"], negative: ["Negative", "neg"], neutral: ["Neutral", "flat"], unclear: ["Unclear", "unk"] };
function newsEffect(v) { const x = NEWS_EFFECTS[v] || NEWS_EFFECTS.unclear; return { label: x[0], tone: x[1] }; }
function newsBasisLabel(b) { return b === "full_text" ? "Full text" : b === "mixed" ? "Part full text" : "Headlines only"; }

/* "12 events go on (5 high) · 31 of 40 articles · limit not filled" */
function newsPassLine(sel) {
  if (!sel) return "";
  const n = (sel.high || 0) + (sel.medium || 0);
  return n + (n === 1 ? " event goes" : " events go") + " on (" + (sel.high || 0) + " high) · " + (sel.articles || 0) + " of " + sel.limit +
    " articles · limit " + (sel.filled ? "filled: the bar may be too low" : "not filled");
}

/* What pressing Analyze will cost, before it starts. */
function newsAnalyzeEstimate(a) {
  a = a || {};
  const companies = a.companies || 0;
  return { companies, calls: companies,
    text: companies + (companies === 1 ? " company" : " companies") + ", up to " + (a.articles || 0) + " articles to download, about " + companies +
      " Sonnet call" + (companies === 1 ? "" : "s") + ". This uses more of your subscription limit than sorting." };
}

/* The soft reminder bar in Events; "" when there is nothing to say. */
function newsReminder(rep) {
  if (!rep || !rep.remind) return "";
  const waiting = rep.new_items + (rep.new_items === 1 ? " new headline" : " new headlines");
  return rep.days_since === null || rep.days_since === undefined ? "No report yet · " + waiting
    : "Last report " + (rep.days_since === 0 ? "today" : rep.days_since + (rep.days_since === 1 ? " day ago" : " days ago")) + " · " + waiting + " since";
}

/* Citations [3] or [3][7] in a report become links to the numbered sources; a source without a
   usable link stays a plain number. Only http(s) links, and nothing that could end the Markdown link early. */
function newsLinkRefs(text, refs) {
  refs = refs || {};
  const one = (k) => { const r = refs[k], u = r && newsSafeUrl(r.url); return u ? "[↗" + k + "](" + u.replace(/\)/g, "%29").replace(/\s/g, "%20") + ")" : "(" + k + ")"; };
  return String(text || "").replace(/(?:\[\d+(?:\s*,\s*\d+)*\])+/g, (run) => run.match(/\d+/g).map(one).join(" "));
}

/* Which steps may start. Weigh waits only for this week's unsorted headlines (older ones are never weighed),
   and Analyze only for what Weigh could still do; once a step has stopped without getting through its queue
   (`sortStalled`, `weighStalled`) the next one opens anyway, with a warning on its button. */
function newsGates(p, st) {
  st = st || {};
  const weekTodo = p.sort.week_todo === undefined ? p.sort.todo : p.sort.week_todo;
  const sortReady = weekTodo === 0, weighReady = p.weigh.todo === 0;
  return { sortReady, weighReady, weekTodo,
    weighOpen: sortReady || !!st.sortStalled, weighAnyway: !sortReady && !!st.sortStalled,
    analyzeOpen: weighReady || !!st.weighStalled, analyzeAnyway: !weighReady && !!st.weighStalled };
}

/* One press of Weigh or Analyze: ask the server again and again. `call(exclude)` makes one request and
   returns its answer; companies named in an answer's `failed` go into `exclude` and are not asked again in this
   loop. It stops when nothing runnable is left, when a request makes no progress and fails nobody new, on an
   error, when `opts.stopped()` says so or after `opts.rounds` requests. `opts.field` is the answer's count of
   what was done. Returns the totals and `stalled` (work was left when it stopped for a reason other than Stop). */
async function newsRunRounds(call, opts) {
  const exclude = new Set(opts.exclude || []), noProfile = new Set();
  const out = { total: 0, missed: 0, headline: 0, left: null, failure: null, filled: false, rounds: 0, failed: [], noProfile: [], stalled: false, stoppedByUser: false };
  for (let round = 1; round <= opts.rounds; round++) {
    if (opts.stopped && opts.stopped()) { out.stoppedByUser = true; break; }
    if (opts.before) opts.before(out);
    let r;
    try { r = await call([...exclude]); }
    catch (err) { out.failure = (err && err.message) || "The request failed."; break; }      // what was done so far is kept in the totals
    out.rounds = round;
    out.total += r[opts.field] || 0; out.missed += r.missed || 0; out.headline += r.headline_only || 0; out.left = r.pending;
    if (r.selection) out.filled = !!r.selection.filled;
    const fresh = (r.failed || []).filter((t) => !exclude.has(t));
    fresh.forEach((t) => exclude.add(t));
    (r.profile_errors || []).forEach((t) => noProfile.add(t));
    if (r.error) { out.failure = r.error; break; }
    if (opts.after) await opts.after(r, out);
    const runnable = r.runnable === undefined ? r.pending : r.runnable;
    if (!runnable) break;
    if (!(r[opts.field] > 0) && !fresh.length) break;
  }
  out.failed = [...exclude]; out.noProfile = [...noProfile];
  out.stalled = !!out.left && !out.stoppedByUser;
  return out;
}

/* "Analyze everything and report": the steps one after another. Each returns its note {kind, text}; a "bad"
   one or Stop ends the run, so a failed step never leads to a report on half the news. */
async function newsRunAll(steps, stopped) {
  const texts = [];
  for (const step of steps) {
    const note = await step();
    texts.push(note.text);
    if (note.kind === "bad") return { kind: "bad", text: texts.join(" ") };
    if (stopped()) { texts.push("Stopped before the next step."); break; }
  }
  return { kind: "ok", text: texts.join(" ") };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { newsRunAll, newsGates, newsRunRounds, newsCategory, newsWhen, newsAgo, newsSafeUrl, newsSourceStates, newsCountsLine, newsParagraphs, newsEmptyText, nwEsc,
    newsLevelBadges, newsVerdict, newsEffect, newsBasisLabel, newsPassLine, newsAnalyzeEstimate, newsReminder, newsLinkRefs };
}

/* ---------- the screens ---------- */
if (typeof document !== "undefined" && document.getElementById("panel-events")) (function () {
  const NEWS = {
    view: "important",     // important | skipped | pending | events | report
    ticker: "",
    data: null,            // the last /api/news answer for the Events table
    selected: null,        // id of the row in the detail panel
    article: null,         // {id, state: "loading" | "done", doc}
    busy: "",              // "refresh" | "sort" | "weigh" | "analyze" | "report"
    events: null,          // the last /api/news/events answer
    selEvent: null,        // id of the event in the detail panel
    selCompany: "",        // a company whose verdict is shown instead of an event
    confirm: "",           // "analyze": the cost bar is open
    reports: { list: null, key: "", doc: null, scope: "week" },
    chain: null,           // {stopped} while "Analyze everything and report" runs
    stop: false,           // Stop was pressed during a sort: finish the batch in hand, then quit
    sortStalled: false,    // the last Sort ended with headlines left: Weigh may start anyway
    weighStalled: false,   // the last Weigh ended with headlines left: Analyze may start anyway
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
  const isList = (view) => view !== "events" && view !== "report";
  const url = (params) => "/api/news?" + Object.entries(params).filter(([, v]) => v !== "" && v !== undefined)
    .map(([k, v]) => encodeURIComponent(k) + "=" + encodeURIComponent(v)).join("&");

  function invalidate() { byTicker.clear(); overview = null; }

  /* ---- Events screen ---- */
  let loadSeq = 0;         // each load() takes a number; an answer that comes back after a newer load() began is dropped
  async function load() {
    const mine = ++loadSeq;
    try {
      const data = await api(url({ ticker: NEWS.ticker, decision: decisionOf(NEWS.view), limit: isList(NEWS.view) ? 300 : 1 }));
      if (mine !== loadSeq) return;
      NEWS.data = data;
      NEWS.error = "";
      const c = NEWS.data.counts, pl = NEWS.data.pipeline;
      if (pl.weigh.todo === 0) NEWS.weighStalled = false;
      if ((pl.sort.week_todo === undefined ? pl.sort.todo : pl.sort.week_todo) === 0) NEWS.sortStalled = false;
      if (!NEWS.chosen) {
        NEWS.chosen = true;
        if (!c.important && c.pending && NEWS.view === "important") { NEWS.view = "pending"; return load(); }
      }
      const rows = NEWS.data.items;
      if (isList(NEWS.view) && !rows.some((r) => r.id === NEWS.selected)) { NEWS.selected = rows.length ? rows[0].id : null; NEWS.article = null; }
      if (NEWS.view === "events") { const ev = await loadEvents(); if (mine !== loadSeq) return; NEWS.events = ev; pickEvent(); }
      if (NEWS.view === "report") { await loadReports(); if (mine !== loadSeq) return; }
    } catch (err) {
      if (mine !== loadSeq) return;
      NEWS.error = err.message || "The news could not be loaded.";
      NEWS.events = null;                // never show the events of an earlier company next to this error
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

  /* ---- the steps: Refresh, Sort, Weigh, Analyze, Report ---- */
  function stepsHtml(d) {
    const p = d.pipeline, c = d.counts, busy = NEWS.busy, stopping = NEWS.stop;
    const total = c.important + c.skipped + c.pending;
    const running = (kind, idle, enabled, count) => busy === kind ? (stopping ? "Stopping…" : "Stop" + (count ? " (" + count + " left)" : "")) : idle;
    const step = (n, state, title, info, buttons) => '<li class="nw-step ' + state + '"><span class="nw-n">' + n + "</span>" +
      '<div class="nw-step-body"><b>' + title + '</b><span class="nw-step-info">' + nwEsc(info) + "</span></div>" +
      '<div class="nw-step-btns">' + buttons + "</div></li>";
    const btn = (act, text, enabled, primary, why) => '<button type="button" class="btn' + (primary ? " btn-primary" : "") + '" data-act="' + act + '"' +
      (enabled ? "" : " disabled") + (why ? ' title="' + nwEsc(why) + '"' : "") + ">" + nwEsc(text) + "</button>";
    const g = newsGates(p, NEWS);
    const sortDone = total > 0 && p.sort.todo === 0, weighDone = p.weigh.todo === 0 && p.weigh.events > 0;
    const est = newsAnalyzeEstimate(p.analyze);
    const analyzeOn = busy === "analyze" ? !stopping : !busy && g.analyzeOpen && p.analyze.companies > 0;
    const stuck = (n, what) => n ? " · " + n + " " + what + " (skipped by the model, not asked again)" : "";
    const reportOn = !busy && p.report.ready > 0;
    return '<ol class="nw-steps">' +
      step(1, d.fetched_at ? "done" : "todo", "Refresh news", "Refreshed " + newsAgo(d.fetched_at),
        btn("refresh", busy === "refresh" ? "Refreshing…" : "Refresh news", !busy, false)) +
      step(2, sortDone ? "done" : "todo", "Sort",
        (p.sort.todo ? p.sort.todo + " headlines to sort" + (p.sort.week_todo !== undefined && p.sort.week_todo !== p.sort.todo ? " (" + p.sort.week_todo + " from the last 7 days)" : "")
          : total ? "all sorted" : "nothing yet") + stuck(p.sort.stuck, "headlines"),
        btn("sort", running("sort", "Sort with Claude" + (p.sort.todo ? " (" + p.sort.todo + ")" : ""), true, p.sort.todo),
          busy === "sort" ? !stopping : !busy && p.sort.todo > 0, true,
          "Claude reads titles and summaries only (Haiku) and keeps or skips each one. It keeps going until everything is sorted or you press Stop.")) +
      step(3, weighDone ? "done" : g.weighOpen ? "todo" : "off", "Weigh",
        (p.weigh.todo ? p.weigh.todo + " headlines to weigh · about " + p.weigh.calls + " Haiku calls" : p.weigh.events + " events this week") + stuck(p.weigh.stuck, "headlines"),
        btn("weigh", running("weigh", (g.weighAnyway ? "Weigh anyway" : "Weigh with Claude") + (p.weigh.todo ? " (" + p.weigh.todo + ")" : ""), true, p.weigh.todo),
          busy === "weigh" ? !stopping : !busy && g.weighOpen && p.weigh.todo > 0, true,
          g.weighAnyway ? g.weekTodo + " headlines from this week are still not sorted. They will be missing from the events." :
          g.sortReady ? "Groups duplicate stories into events and scores each against the business and the thesis, on titles and summaries only." : "Sort this week's headlines first.")) +
      step(4, p.report.ready && !p.analyze.companies ? "done" : g.analyzeOpen && p.weigh.events > 0 ? "todo" : "off", "Analyze, then report",
        newsPassLine(p.analyze.passes ? { high: p.analyze.high, medium: p.analyze.medium, articles: p.analyze.articles, limit: p.analyze.limit, filled: p.analyze.filled } : null) ||
          "no event goes on yet",
        btn("analyze", busy === "analyze" ? (stopping ? "Stopping…" : "Stop" + (p.analyze.companies ? " (" + p.analyze.companies + " left)" : "")) :
          g.analyzeAnyway ? "Analyze anyway (" + p.weigh.todo + " not weighed)" : "Analyze with Claude" + (p.analyze.companies ? " (" + p.analyze.companies + ")" : ""), analyzeOn, true,
          g.analyzeAnyway ? p.weigh.todo + " headlines were not weighed, so their events are missing from this analysis. " + est.text :
          g.weighReady ? est.text : "Weigh the headlines first.") +
        btn("open-report", "Report", reportOn || NEWS.view === "report", false, p.report.ready ? "" : "Analyze first.")) +
      "</ol>" + '<div class="nw-all">' +
      btn("all", NEWS.chain ? (NEWS.chain.stopped ? "Stopping…" : "Stop all") : "Analyze everything and report",
        NEWS.chain ? !NEWS.chain.stopped : !busy, !NEWS.chain,
        "Refresh, Sort, Weigh, Analyze and write the report for all companies. No further questions; it uses your subscription limit.") + "</div>";
  }

  function confirmHtml(d) {
    if (NEWS.confirm !== "analyze") return "";
    const est = newsAnalyzeEstimate(d.pipeline.analyze);
    return '<div class="nw-confirm" role="alertdialog" aria-label="Confirm analysis"><div><b>Analyze ' + est.companies + (est.companies === 1 ? " company" : " companies") + "?</b> " +
      nwEsc(est.text) + '</div><div class="nw-step-btns"><button type="button" class="btn btn-primary" data-act="analyze-go">Start</button>' +
      '<button type="button" class="btn" data-act="confirm-cancel">Cancel</button></div></div>';
  }

  /* ---- the Events view: weighed events, the company verdicts ---- */
  const badgeHtml = (b) => '<span class="nw-lv ' + (b.level || "none") + '">' + nwEsc(b.text) + "</span>";
  const toneTag = (label, tone) => '<span class="nw-tone ' + tone + '">' + nwEsc(label) + "</span>";

  function verdictHtml(a) {
    if (!a) return "";
    const v = newsVerdict(a.verdict), ef = newsEffect(a.effect);
    const bySource = {};
    (a.sources || []).forEach((s) => { bySource[s.id] = s; });
    const cite = (id) => { const s = bySource[id], u = s && newsSafeUrl(s.url); return u ? ' <a class="nw-cite" href="' + nwEsc(u) + '" target="_blank" rel="noopener noreferrer" title="' + nwEsc(s.headline) + '">↗' + nwEsc(s.source || "source") + "</a>" : ""; };
    const bt = a.breaks_thesis || {};
    return '<div class="nw-verdict"><div class="nw-lab">Verdict for ' + nwEsc(a.ticker) + " · " + nwEsc(newsWhen(a.generated_at)) + "</div>" +
      '<div class="nw-chips">' + toneTag(v.label, v.tone) + toneTag("Effect: " + ef.label, ef.tone) +
      '<span class="nw-tag' + (a.basis === "headline_only" ? " warn" : "") + '">' + nwEsc(newsBasisLabel(a.basis)) + "</span>" +
      (a.has_thesis ? "" : '<span class="nw-tag">No thesis profile</span>') + "</div>" +
      "<p>" + nwEsc(a.summary) + "</p>" +
      (a.facts && a.facts.length ? '<ul class="nw-facts">' + a.facts.map((f) => "<li>" + nwEsc(f.text) + (f.items || []).map(cite).join("") + "</li>").join("") + "</ul>" : "") +
      (bt.close ? '<div class="nw-break"><b>Close to what would break the thesis</b>' + (bt.condition ? ": " + nwEsc(bt.condition) : "") + "</div>" : "") +
      (a.watch ? '<div class="nw-lab">Watch</div><p>' + nwEsc(a.watch) + "</p>" : "") + "</div>";
  }

  function eventDetail(e, analyses) {
    if (!e) return '<p class="nw-empty">Pick an event to see how it was scored and which sources it rests on.</p>';
    const reps = e.items.filter((i) => i.rep);
    return '<div class="nw-chips"><span class="nw-tag tk">' + nwEsc(e.ticker) + "</span>" + newsLevelBadges(e).map(badgeHtml).join("") +
        (e.selected ? '<span class="nw-tag read">goes to analysis</span>' : e.passes ? '<span class="nw-tag warn">over the article limit</span>' : "") + "</div>" +
      '<h3 class="nw-dh">' + nwEsc(e.title) + "</h3>" +
      '<div class="nw-meta">' + nwEsc(newsWhen(e.published) + " · " + e.item_count + (e.item_count === 1 ? " source" : " sources")) + "</div>" +
      '<div class="nw-lab">Business</div><p>' + nwEsc(e.business_reason || "no reason given") + "</p>" +
      '<div class="nw-lab">Thesis</div><p>' + nwEsc(e.thesis ? e.thesis_reason || "no reason given" : "This company has no thesis profile, so only the business score counts.") + "</p>" +
      '<div class="nw-lab">Sources' + (reps.length ? " · the marked ones are downloaded" : "") + '</div><ul class="nw-srcs">' +
      e.items.map((i) => { const u = newsSafeUrl(i.url); return "<li>" + (u ? '<a href="' + nwEsc(u) + '" target="_blank" rel="noopener noreferrer">' + nwEsc(i.headline) + "</a>" : nwEsc(i.headline)) +
        ' <span class="nw-meta">' + nwEsc([i.source, newsWhen(i.published)].filter(Boolean).join(" · ")) + "</span>" + (i.rep ? ' <span class="nw-tag read">download</span>' : "") + "</li>"; }).join("") + "</ul>" +
      verdictHtml(analyses[e.ticker]);
  }

  function eventsBody(d) {
    const E = NEWS.events;
    if (!E) return '<section class="card nw-card"><p class="nw-empty">' + nwEsc(NEWS.error || "Loading the events…") + "</p></section>";
    const sel = E.events.find((e) => e.id === NEWS.selEvent) || null;
    const verdicts = Object.values(E.companies || {}).sort((a, b) => a.ticker.localeCompare(b.ticker));
    const none = d.pipeline.weigh.todo ? "Nothing is weighed yet. Press Weigh with Claude." : d.pipeline.weigh.events ? "No events for this company." : "No events yet. Sort the headlines, then press Weigh with Claude.";
    const rows = E.events.map((e) => '<tr class="nw-row' + (e.passes ? "" : " skipped") + (e.id === NEWS.selEvent ? " on" : "") + '" data-ev="' + nwEsc(e.id) + '" tabindex="0">' +
      '<td class="tkr nw-t">' + nwEsc(e.ticker) + "</td>" +
      '<td class="nw-h">' + nwEsc(e.title) + (e.selected ? ' <span class="nw-tag read">read</span>' : "") + "</td>" +
      '<td class="nw-lvs">' + newsLevelBadges(e).map(badgeHtml).join("") + "</td>" +
      '<td class="num">' + e.item_count + "</td>" +
      '<td class="nw-d num">' + nwEsc(newsWhen(e.published)) + "</td></tr>").join("");
    return '<div class="nw-grid"><section class="card nw-card nw-list"><div class="nw-passline">' + nwEsc(newsPassLine(E.selection)) + "</div>" +
      (verdicts.length ? '<div class="nw-verdicts" role="group" aria-label="Company verdicts">' + verdicts.map((a) => {
        const v = newsVerdict(a.verdict);
        return '<button type="button" class="nw-vchip ' + v.tone + (NEWS.selCompany === a.ticker && !sel ? " on" : "") + '" data-vc="' + nwEsc(a.ticker) + '"><b>' + nwEsc(a.ticker) + "</b> " + nwEsc(v.label) +
          (a.breaks_thesis && a.breaks_thesis.close ? " ⚠" : "") + "</button>"; }).join("") + "</div>" : "") +
      (E.events.length ? '<div class="table-scroll"><table class="nw-table nw-ev"><thead><tr><th>Company</th><th>Event</th><th>Scores</th><th class="num">Sources</th><th class="num">Date</th></tr></thead><tbody>' + rows + "</tbody></table></div>"
        : '<p class="nw-empty">' + nwEsc(none) + "</p>") + "</section>" +
      '<aside class="card nw-card nw-detail" aria-live="polite">' +
        (sel ? eventDetail(sel, E.companies || {}) : NEWS.selCompany && (E.companies || {})[NEWS.selCompany] ? verdictHtml(E.companies[NEWS.selCompany]) : eventDetail(null, {})) + "</aside></div>";
  }

  /* ---- the Report view ---- */
  function reportBody(d) {
    const R = NEWS.reports, p = d.pipeline;
    const waiting = p.analyze.companies;
    const pills = (R.list || []).map((r) => '<button type="button" class="nw-pill" data-report="' + nwEsc(r.key) + '" aria-pressed="' + (R.key === r.key) + '">' +
      nwEsc(r.scope_label + " · " + r.date) + ' <span class="num">' + r.count + "</span></button>").join("");
    let doc = "";
    if (R.doc) {
      const md = typeof window.analystMarkdown === "function" ? window.analystMarkdown(newsLinkRefs(R.doc.text, R.doc.refs)) :
        newsParagraphs(R.doc.text).map((x) => "<p>" + nwEsc(x) + "</p>").join("");
      const refs = Object.entries(R.doc.refs || {}).sort((a, b) => a[0] - b[0]);
      doc = '<div class="nw-rep-meta">' + nwEsc([R.doc.scope_label, R.doc.date, R.doc.count + " companies",
          R.doc.headline_only ? R.doc.headline_only + " from headlines only" : "", "written by " + (R.doc.model || "Claude")].filter(Boolean).join(" · ")) + "</div>" +
        '<div class="nw-md">' + md + "</div>" +
        '<details class="nw-refs"><summary>Sources (' + refs.length + ")</summary><ol>" + refs.map(([k, r]) => { const u = newsSafeUrl(r.url);
          return '<li value="' + nwEsc(k) + '">' + nwEsc(r.ticker) + " · " + (u ? '<a href="' + nwEsc(u) + '" target="_blank" rel="noopener noreferrer">' + nwEsc(r.headline) + "</a>" : nwEsc(r.headline)) +
            ' <span class="nw-meta">' + nwEsc(r.source || "") + "</span> " + (r.basis === "headline_only" ? '<span class="nw-tag warn">headline only</span>' : "") + "</li>"; }).join("") + "</ol></details>";
    } else if (NEWS.busy === "report") doc = '<p class="nw-empty">Claude is writing the report…</p>';
    else doc = '<p class="nw-empty">' + nwEsc(p.report.ready ? "Choose a period and press Write report." : "Nothing is analysed yet. Press Analyze with Claude first.") + "</p>";
    return '<section class="card nw-card nw-report"><div class="nw-rep-bar">' +
      '<select class="period-select" id="nw-scope" aria-label="Report period"><option value="week"' + (R.scope === "week" ? " selected" : "") + '>Last 7 days</option><option value="day"' + (R.scope === "day" ? " selected" : "") + ">Today</option></select>" +
      '<button type="button" class="btn btn-primary" data-act="write-report"' + (NEWS.busy || !p.report.ready || waiting ? " disabled" : "") +
        ' title="One Claude call (Sonnet) on the finished company verdicts.">' + (NEWS.busy === "report" ? "Writing…" : "Write report") + "</button>" +
      '<span class="nw-meta">' + nwEsc(p.report.ready + " companies analysed" + (waiting ? " · " + waiting + " still waiting for Analyze" : "")) + "</span></div>" +
      (pills ? '<div class="nw-pills" role="group" aria-label="Earlier reports">' + pills + "</div>" : "") + doc + "</section>";
  }

  function renderEvents() {
    const d = NEWS.data;
    if (!d) {
      panel.innerHTML = '<section class="card nw-card"><p class="nw-empty">' + nwEsc(NEWS.error || "Loading the news…") + "</p></section>";
      return;
    }
    const sel = d.items.find((r) => r.id === NEWS.selected) || null;
    const tickers = d.tickers || [];
    const c = d.counts, p = d.pipeline;
    const seg = (v, label, n) => '<button type="button" data-view="' + v + '" aria-pressed="' + (NEWS.view === v) + '">' + label +
      (n === undefined ? "" : ' <span class="num">' + n + "</span>") + "</button>";
    const note = NEWS.error ? { kind: "bad", text: NEWS.error } : NEWS.note;
    const remind = newsReminder(p.report);
    const listView = NEWS.view !== "events" && NEWS.view !== "report";
    panel.innerHTML =
      '<section class="card nw-card nw-top">' +
        '<div class="nw-head"><div><h2 class="nw-title">News and events</h2><div class="nw-sub" id="nw-sub">' + nwEsc(newsCountsLine(c)) + "</div></div>" +
          '<div class="nw-controls">' +
            '<select class="period-select" id="nw-ticker" aria-label="Company">' +
              '<option value="">All companies</option>' + tickers.map((t) => '<option value="' + nwEsc(t) + '"' + (t === NEWS.ticker ? " selected" : "") + ">" + nwEsc(t) + "</option>").join("") + "</select>" +
            '<span class="nw-seg" role="group" aria-label="Show">' + seg("important", "Important", c.important) + seg("skipped", "Skipped", c.skipped) + seg("pending", "Not sorted", c.pending) +
              seg("events", "Events", p.weigh.events) + seg("report", "Report") + "</span>" +
          "</div></div>" +
        stepsHtml(d) + confirmHtml(d) +
        (remind ? '<div class="nw-remind" role="status">' + nwEsc(remind) + '. The weekly routine is the steps above, in order.</div>' : "") +
        '<div class="nw-status"><span class="nw-last">Refreshed ' + nwEsc(newsAgo(d.fetched_at)) + "</span>" + sourceStrip(d) + "</div>" +
        (note ? '<div class="nw-note ' + nwEsc(note.kind) + '" role="status">' + nwEsc(note.text) + "</div>" : "") +
      "</section>" +
      (NEWS.view === "events" ? eventsBody(d) : NEWS.view === "report" ? reportBody(d) :
      '<div class="nw-grid"><section class="card nw-card nw-list"><div class="table-scroll"><table class="nw-table"><thead><tr>' +
        "<th>Company</th><th>Headline</th><th>Source</th><th>Date</th><th>Category</th><th>Importance</th><th class=\"nw-why\">Reason</th></tr></thead><tbody>" +
        d.items.map(rowHtml).join("") + "</tbody></table></div>" +
        (d.items.length ? "" : '<p class="nw-empty">' + nwEsc(newsEmptyText(c, NEWS.view)) + "</p>") + "</section>" +
      '<aside class="card nw-card nw-detail" aria-live="polite">' + detailHtml(sel) + "</aside></div>");
  }

  panel.addEventListener("click", (e) => {
    const view = e.target.closest("[data-view]");
    if (view) { NEWS.view = view.dataset.view; NEWS.chosen = true; NEWS.confirm = ""; return load(); }
    const act = e.target.closest("[data-act]");
    if (act) return doAct(act.dataset.act);
    const ev = e.target.closest("tr[data-ev]");
    if (ev) { NEWS.selEvent = ev.dataset.ev; NEWS.selCompany = ""; return renderEvents(); }
    const vc = e.target.closest("[data-vc]");
    if (vc) { NEWS.selEvent = null; NEWS.selCompany = vc.dataset.vc; return renderEvents(); }
    const rep = e.target.closest("[data-report]");
    if (rep) return openReport(rep.dataset.report);
    const row = e.target.closest("tr[data-id]");
    if (row) { NEWS.selected = row.dataset.id; NEWS.article = null; renderEvents(); }
  });
  panel.addEventListener("keydown", (e) => {
    const ev = e.target.closest && e.target.closest("tr[data-ev]");
    if (ev && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); NEWS.selEvent = ev.dataset.ev; NEWS.selCompany = ""; return renderEvents(); }
    const row = e.target.closest && e.target.closest("tr[data-id]");
    if (row && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); NEWS.selected = row.dataset.id; NEWS.article = null; renderEvents(); }
  });
  panel.addEventListener("change", (e) => {
    if (e.target.id === "nw-ticker") { NEWS.ticker = e.target.value; NEWS.selEvent = null; NEWS.selCompany = ""; load(); }
    if (e.target.id === "nw-scope") NEWS.reports.scope = e.target.value;
  });

  function doAct(act) {
    if (NEWS.chain) {
      if (act === "all" || act === NEWS.busy) { NEWS.chain.stopped = NEWS.stop = true; return renderEvents(); }
      if (["refresh", "sort", "weigh", "analyze", "analyze-go", "write-report"].includes(act)) return;    // the run owns the steps
    }
    if (act === "all") return runAll();
    if (act === "refresh") return refresh();
    if (act === "sort") return sort();
    if (act === "weigh") return runLoop("weigh");
    if (act === "analyze") { if (NEWS.busy === "analyze") return runLoop("analyze"); NEWS.confirm = "analyze"; return renderEvents(); }
    if (act === "analyze-go") return runLoop("analyze");
    if (act === "confirm-cancel") { NEWS.confirm = ""; return renderEvents(); }
    if (act === "open-report") { NEWS.view = "report"; NEWS.chosen = true; return load(); }
    if (act === "write-report") return writeReport();
    return read();
  }

  async function refresh() {
    NEWS.busy = "refresh";
    NEWS.note = { kind: "info", text: "Fetching headlines from Finnhub and the SEC. This can take up to a minute." };
    renderEvents();
    try {
      const r = await api("/api/news/refresh", {});
      NEWS.note = { kind: "ok", text: r.added ? r.added + " new headline" + (r.added === 1 ? "" : "s") + "." : "Nothing new since the last refresh." };
    } catch (err) {
      NEWS.note = { kind: "bad", text: err.message || "The refresh failed." };
    }
    const note = NEWS.note;
    NEWS.busy = "";
    invalidate();
    await load();
    loadOverview();
    return note;
  }

  /* One press sorts the whole queue: the server takes up to 120 headlines per call, so this
     asks again until nothing is left, it stops making progress, an error comes back, or
     you press Stop (which finishes the batch in hand first). The company chosen in the list
     is the company sorted: the request always says which, or "" for all. */
  async function sort(ticker = NEWS.ticker) {
    if (NEWS.busy === "sort") { NEWS.stop = true; renderEvents(); return; }
    NEWS.busy = "sort"; NEWS.stop = false;
    let res;
    try {
      res = await newsRunRounds((exclude) => api("/api/news/classify", { ticker, exclude }), {
        field: "classified", rounds: 40, stopped: () => NEWS.stop,
        before: (o) => { NEWS.note = { kind: "info", text: "Claude is sorting" + (o.total ? " (" + o.total + " done so far)" : "") + ". You can keep reading; Stop ends it after the current batch." }; renderEvents(); },
        after: async () => { invalidate(); await load(); },        // the table and counts fill in as each round finishes
      });
    } catch (err) {
      res = { total: 0, missed: 0, left: null, failure: err.message || "Sorting failed.", stalled: false };     // e.g. "run `claude auth login`"
    }
    const bits = [res.total + " sorted"];
    if (res.missed) bits.push(res.missed + " skipped by the model, asked again up to three times");
    if (res.left) bits.push(res.left + " still waiting");
    const stopped = NEWS.stop;
    NEWS.sortStalled = !!res.stalled || !!res.failure;           // whatever is left must not hold up Weigh for ever
    NEWS.note = res.failure ? { kind: "bad", text: bits.join(", ") + ". Stopped: " + res.failure }
      : { kind: "ok", text: bits.join(", ") + (stopped ? ". Stopped by you." : ".") };
    if (!res.failure && NEWS.view === "pending" && !res.left) NEWS.view = "important";
    const note = NEWS.note;
    NEWS.busy = ""; NEWS.stop = false;
    invalidate();
    await load();
    loadOverview();
    return note;
  }

  /* Weigh and Analyze run like Sort: one press, request after request until nothing runnable is left,
     no progress is made, an error comes back, or you press Stop (the request in hand finishes first).
     A company the server reports as failed is left out of the following requests of the same press. */
  const LOOPS = {
    weigh: { path: "/api/news/weigh", field: "weighed", doing: "Claude is weighing the headlines", unit: "weighed", rounds: 60 },
    analyze: { path: "/api/news/analyze", field: "analyzed", doing: "Claude is downloading and reading the articles", unit: "companies done", rounds: 40 },
  };
  async function runLoop(kind, ticker = NEWS.ticker) {     // the company shown when the button was pressed, whatever is picked later
    if (NEWS.busy === kind) { NEWS.stop = true; renderEvents(); return; }
    if (NEWS.busy) return;
    const L = LOOPS[kind];
    NEWS.busy = kind; NEWS.stop = false; NEWS.confirm = "";
    let res;
    try {
      res = await newsRunRounds((exclude) => api(L.path, { ticker, exclude }), {
        field: L.field, rounds: L.rounds, stopped: () => NEWS.stop,
        before: (o) => { NEWS.note = { kind: "info", text: L.doing + (o.total ? " (" + o.total + " " + L.unit + " so far)" : "") + ". Stop ends it after the current request." }; renderEvents(); },
        after: () => load(),
      });
    } catch (err) {
      res = { total: 0, missed: 0, headline: 0, left: null, failure: err.message || L.doing + " failed.", filled: false, failed: [], noProfile: [], stalled: true };
    }
    const bits = [res.total + " " + L.unit];
    if (res.missed) bits.push(res.missed + " not answered by the model, they will be asked again");
    if (res.failed.length) bits.push("no usable answer for " + res.failed.join(", ") + " (left for the next press)");
    if (res.noProfile.length) bits.push("the profile of " + res.noProfile.join(", ") + " could not be read, so " + (res.noProfile.length === 1 ? "that company was" : "those companies were") + " skipped");
    if (res.headline) bits.push(res.headline + " from headlines only (the page could not be read)");
    if (res.left) bits.push(res.left + " still waiting");
    if (res.filled) bits.push("the article limit was filled, so the bar may be too low");
    if (kind === "weigh") NEWS.weighStalled = !!res.stalled || !!res.failure;     // whatever is left must not hold up Analyze for ever
    NEWS.note = res.failure ? { kind: "bad", text: bits.join(", ") + ". Stopped: " + res.failure }
      : { kind: "ok", text: bits.join(", ") + (NEWS.stop ? ". Stopped by you." : ".") };
    const note = NEWS.note;
    NEWS.busy = ""; NEWS.stop = false;
    await load();
    return note;
  }

  function loadEvents() {
    return api("/api/news/events" + (NEWS.ticker ? "?ticker=" + encodeURIComponent(NEWS.ticker) : ""));
  }

  function pickEvent() {
    if (!NEWS.events.events.some((e) => e.id === NEWS.selEvent)) NEWS.selEvent = NEWS.selCompany ? null : NEWS.events.events.length ? NEWS.events.events[0].id : null;
  }

  async function loadReports() {
    const R = NEWS.reports;
    R.list = (await api("/api/news/reports")).reports;
    if (!R.key && R.list.length) await openReport(R.list[0].key, true);
  }

  async function openReport(key, quiet) {
    const R = NEWS.reports;
    R.key = key; R.doc = null;
    if (!quiet) renderEvents();
    try { R.doc = await api("/api/news/report?key=" + encodeURIComponent(key)); }
    catch (err) { NEWS.note = { kind: "bad", text: err.message || "The report could not be opened." }; }
    if (!quiet) renderEvents();
  }

  async function writeReport() {
    if (NEWS.busy) return;
    NEWS.busy = "report";
    NEWS.note = { kind: "info", text: "Claude is writing the report from the company verdicts." };
    NEWS.reports.doc = null;
    renderEvents();
    try {
      const doc = await api("/api/news/report", { scope: NEWS.reports.scope });
      NEWS.reports.doc = doc; NEWS.reports.key = doc.key;
      NEWS.note = { kind: "ok", text: "Report written: " + doc.scope_label + ", " + doc.count + (doc.count === 1 ? " company." : " companies.") };
    } catch (err) {
      NEWS.note = { kind: "bad", text: err.message || "The report could not be written." };
    }
    const note = NEWS.note;
    NEWS.busy = "";
    await load();
    return note;
  }

  async function runAll() {
    if (NEWS.busy) return;
    const chain = NEWS.chain = { stopped: false };
    NEWS.confirm = "";
    let note;
    try {
      note = await newsRunAll([refresh, () => sort(""), () => runLoop("weigh", ""), () => runLoop("analyze", ""),
        () => { NEWS.view = "report"; NEWS.chosen = true; return writeReport(); }], () => chain.stopped);
    } catch (err) {
      note = { kind: "bad", text: err.message || "The run failed." };
    }
    NEWS.chain = null; NEWS.busy = ""; NEWS.stop = false; NEWS.note = note;
    await load();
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
