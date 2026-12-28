"use strict";

/* News and events: the Events screen (four steps over a grid of tiles, one per
   company or one per stage, each opening in a window), the "Important for your
   companies" card on the Overview and the News card on a company page. The server
   (app/news.py) collects headlines when you press Refresh news and sorts them when
   you press Sort with Claude; nothing here runs on a timer and every figure shown
   is read from /api/news.

   Loaded after app.js (TABS, showTab, SERVER, POSITIONS, api, $), motion.js (M) and company.js
   (COMPANY, openCompany, esc). company.js calls renderNews() when it draws a
   company's Overview. The pure helpers at the top have no DOM; scripts/test_news.js
   runs them under node. */

const NEWS_CATEGORIES = {
  RESULTS: "Results", RATING: "Rating", DEAL: "Deal", POSITION: "Position", REGULATION: "Regulation",
  OPERATIONS: "Operations", OTHER_FACT: "Other fact",
  NOT_ABOUT_COMPANY: "Not about the company", NO_FACT: "No new fact", PRICE_MOVE: "Price move",
};
const NEWS_SOURCES = { finnhub: "Finnhub", sec: "SEC filings" };   // Google News is off (news.py: REFRESH_SOURCES)
const NEWS_SEARCH = "Claude's search";   // only for companies neither of them covers (news.py: search_uncovered)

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
  const out = Object.keys(NEWS_SOURCES).map((name) => {
    const s = (sources || {})[name];
    const label = NEWS_SOURCES[name];
    if (name === "finnhub" && hasKey === false) return { name, label, state: "off", text: "needs FINNHUB_API_KEY in the environment" };
    if (!s) return { name, label, state: "never", text: "not fetched yet" };
    const missed = (s.failed || []).length;
    if (!s.ok) return { name, label, state: "failed", text: s.error || "failed" };
    if (missed) return { name, label, state: "partial", text: s.count + " items; none for " + s.failed.join(", ") + (s.error ? " (" + s.error + ")" : "") };
    return { name, label, state: "ok", text: s.count === 1 ? "1 item" : s.count + " items" };
  });
  const s = (sources || {}).search;
  if (!s) return out;
  const names = (s.companies || []).join(", "), failed = (s.failed || []).join(", ");
  const text = [names && (s.count === 1 ? "1 article" : (s.count || 0) + " articles") + " for " + names,
    s.left_out && s.left_out + " left out: the page did not open or its date did not fit",
    failed && "failed for " + failed + (s.error ? " (" + s.error + ")" : ""),
    s.waiting && s.waiting.length && "next refresh: " + s.waiting.join(", ")].filter(Boolean).join("; ");
  return out.concat({ name: "search", label: NEWS_SEARCH, state: !s.ok ? "failed" : failed ? "partial" : "ok", text });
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
const NEWS_CERTAINTY = { confirmed: ["Confirmed", "pos"], reported: ["Reported", "flat"], opinion: ["Opinion", "unk"], headline: ["Headline only", "unk"] };
function newsCertainty(v) { const x = NEWS_CERTAINTY[v] || NEWS_CERTAINTY.reported; return { label: x[0], tone: x[1] }; }
const NEWS_PILLARS = { stronger: ["Stronger", "pos"], weaker: ["Weaker", "neg"], unchanged: ["Unchanged", "flat"], no_data: ["Not in the news", "none"] };
function newsPillar(v) { const x = NEWS_PILLARS[v] || NEWS_PILLARS.no_data; return { label: x[0], tone: x[1] }; }
/* A report can be written before every company has a long analysis: say which chapters are short, and what to press. */
function newsShortNote(short) {
  return short && short.length ? " Short chapters, from older analyses: " + short.join(", ") + ". Press Analyze, then Report, for the full ones." : "";
}
/* The companies a report has a chapter on, for its row of shortcuts: "### NVDA — teza słabsza" (news.py: company_chapters). */
function newsReportCompanies(text) { return [...String(text || "").matchAll(/^### (\S+) — /gm)].map((m) => m[1]); }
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

/* ---- the tiles ---- */
const newsPlural = (n, one, many) => n + " " + (n === 1 ? one : many || one + "s");

/* Which company comes first: close to breaking its thesis, then a verdict that changed something, then how much important news it has. */
function newsTileRank(verdict, important, pending) {
  const said = !verdict ? 0 : { weaker: 40, thesis_stronger: 35, unclear: 30 }[verdict.verdict] || 20;
  return (verdict && verdict.breaks_thesis && verdict.breaks_thesis.close ? 100 : 0) + said + Math.min(9, important || 0) + (pending ? .5 : 0);
}

/* Widths on a 12-column grid: the first two are half, the rest a third, and the last row is always filled. */
function newsSpans(n) {
  if (n === 1) return [12];
  const rest = n - 2, left = rest % 3;
  return Array.from({ length: n }, (_, i) => i < 2 ? 6 : rest === 1 ? 12 : left && i >= n - (left === 1 ? 4 : 2) ? 6 : 4);
}

/* The few headlines a tile has room for: what waits for Sort first (without crowding out the important ones), then important, then skipped. */
function newsPick(pending, important, skipped, room) {
  const total = pending.length + important.length + skipped.length;
  if (total === room + 1) room = total;                                         // "1 more" takes the room of the headline itself
  const p = pending.slice(0, Math.max(2, room - important.length)), i = important.slice(0, room - p.length);
  return p.concat(i, skipped.slice(0, room - p.length - i.length));
}

/* What stands in a company's tile while it has no verdict. */
function newsCompanyState(c) {
  if (c.events.some((e) => e.selected)) return c.busy === "analyze" ? "In the queue: Claude is reading the articles." : "Waiting for Analyze.";
  if (c.events.length) return "No verdict: no event goes on.";
  if (c.important) return c.busy === "weigh" ? "In the queue: Claude is weighing the headlines." : "Nothing is weighed yet.";
  if (c.pending) return c.busy === "sort" ? "In the queue: Claude is sorting the headlines." : "Nothing is sorted yet.";
  return c.skipped ? "Nothing important: every headline was skipped." : "No news yet.";
}

/* The first points of a report as plain lines, for its tile: no headings, list marks, bold or citations. */
function newsReportGist(text, most) {
  const out = [];
  for (const raw of String(text || "").split("\n")) {
    const line = raw.trim();
    if (/^#/.test(line)) { if (out.length) break; continue; }                   // the first section is enough
    const plain = line.replace(/^([-*+]|\d+[.)])\s+/, "").replace(/\s*\[\d+(\s*,\s*\d+)*\]/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|__|`/g, "").trim();
    if (plain && !/^[-*_]{3,}$/.test(plain)) out.push(plain);
    if (out.length >= (most || 3)) break;
  }
  return out;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { newsShortNote, newsRunAll, newsGates, newsRunRounds, newsCategory, newsWhen, newsAgo, newsSafeUrl, newsSourceStates, newsCountsLine, newsParagraphs, newsEmptyText, nwEsc,
    newsLevelBadges, newsVerdict, newsEffect, newsBasisLabel, newsPassLine, newsAnalyzeEstimate, newsReminder, newsLinkRefs,
    newsPlural, newsTileRank, newsSpans, newsPick, newsCompanyState, newsReportGist, newsCertainty, newsPillar, newsReportCompanies };
}

/* ---------- the screens ---------- */
if (typeof document !== "undefined" && document.getElementById("panel-events")) (function () {
  const NEWS = {
    by: "co",              // tiles per company ("co") or per stage ("stage")
    ticker: "",            // the company filter
    data: null,            // the last answers together: {ticker, tickers, items (id -> headline), counts, pipeline, sources, events, companies, selection}
    open: new Set(),       // rows unfolded in the page: "n:<headline>", "e:<event>", "v:<ticker>"
    art: {},               // headline id -> {state: "loading" | "done", doc}
    busy: "",              // "refresh" | "sort" | "weigh" | "analyze" | "report"
    confirm: false,        // the cost of Analyze is on screen, waiting for Start
    reports: { list: [], key: "", doc: null, scope: "week", refs: false },
    chain: null,           // {stopped} while "Analyze everything and report" runs
    stop: false,           // Stop was pressed: finish the request in hand, then quit
    sortStalled: false,    // the last Sort ended with headlines left: Weigh may start anyway
    weighStalled: false,   // the last Weigh ended with headlines left: Analyze may start anyway
    note: null,            // {kind: "ok" | "bad" | "info", text, at: the step it is about}
    error: "",
    order: [],             // the companies as last laid out; kept while a step runs, so tiles do not swap under your eyes
    want: null,            // what openEvents() asked for, done after the next load
  };
  let overview = null;     // {items, counts} for the Overview card
  const byTicker = new Map();
  let scopeStamp = "";
  const coMode = { value: "important" };

  TABS.push("events");
  $("tab-events").addEventListener("click", () => showTab("events"));
  const panel = $("panel-events");
  const NW = M.scope();
  new MutationObserver(() => { if (!panel.hidden) load(); else if (win) win.close(); }).observe(panel, { attributes: true, attributeFilter: ["hidden"] });

  const url = (params) => "/api/news?" + Object.entries(params).filter(([, v]) => v !== "" && v !== undefined)
    .map(([k, v]) => encodeURIComponent(k) + "=" + encodeURIComponent(v)).join("&");
  function invalidate() { byTicker.clear(); overview = null; }

  /* ---- loading ---- */
  const MOST = 500;        // what the server returns in one list
  let loadSeq = 0;         // each load() takes a number; an answer that comes back after a newer load() began is dropped
  async function load(fx) {
    const mine = ++loadSeq, ticker = NEWS.ticker, R = NEWS.reports;
    try {
      const [all, ev, reps] = await Promise.all([api(url({ ticker, limit: MOST })),
        api("/api/news/events" + (ticker ? "?ticker=" + encodeURIComponent(ticker) : "")), api("/api/news/reports")]);
      if (mine !== loadSeq) return;
      if (ticker && !all.tickers.includes(ticker)) { NEWS.ticker = ""; return load(fx); }      // another portfolio: the filter means nothing there
      const c = all.counts, total = c.important + c.skipped + c.pending;
      const lists = [all.items], opened = win && win.key.startsWith("co:") ? win.key.slice(3) : "";
      if (total > all.items.length) {        // more than one answer holds: the important and the waiting ones must all be here
        const more = await Promise.all([api(url({ ticker, decision: "important", limit: MOST })), api(url({ ticker, decision: "pending", limit: MOST })),
          ...(opened ? [api(url({ ticker: opened, limit: MOST }))] : [])]);
        if (mine !== loadSeq) return;
        more.forEach((d) => lists.push(d.items));
      }
      R.list = reps.reports;
      if (R.list.length && (!R.key || (!R.doc && NEWS.busy !== "report"))) {
        const key = R.list.some((r) => r.key === R.key) ? R.key : R.list[0].key;
        const doc = await api("/api/news/report?key=" + encodeURIComponent(key)).catch(() => null);
        if (mine !== loadSeq) return;
        R.key = key; R.doc = doc;
      }
      NEWS.data = { ticker, tickers: all.tickers || [], items: new Map(lists.flat().map((r) => [r.id, r])), total, counts: c, pipeline: all.pipeline, sources: all.sources, fetched_at: all.fetched_at,
        has_finnhub_key: all.has_finnhub_key, events: ev.events, eventsTotal: ev.total, companies: ev.companies || {}, selection: ev.selection };
      NEWS.error = "";
      const p = all.pipeline;
      if (p.weigh.todo === 0) NEWS.weighStalled = false;
      if ((p.sort.week_todo === undefined ? p.sort.todo : p.sort.week_todo) === 0) NEWS.sortStalled = false;
    } catch (err) {
      if (mine !== loadSeq) return;
      NEWS.error = "The news could not be loaded: " + (err.message || "no answer") + ".";
      if (NEWS.data) NEWS.ticker = NEWS.data.ticker;       // what is on screen stays, under its own company
      NEWS.want = null;
    }
    draw(fx);
    if (NEWS.data && NEWS.want) follow();
  }

  /* what a card or another screen asked for: one headline of a company, or one of the lists */
  function follow() {
    const w = NEWS.want; NEWS.want = null;
    if (w.id) {
      const r = NEWS.data.items.get(w.id);
      if (!r) return;
      if (NEWS.ticker !== r.ticker || NEWS.by !== "co") return openTile("co:" + r.ticker, null, "n:" + r.id);
      NEWS.open.add("n:" + r.id); draw({ kind: "open", key: "n:" + r.id });
      const at = panel.querySelector('[data-open="n:' + CSS.escape(r.id) + '"]');
      if (at) { at.scrollIntoView({ block: "center" }); at.focus({ preventScroll: true }); }
    } else if (w.view && STAGES["view:" + w.view]) openTile("view:" + w.view);
  }

  /* ---- what the data says ---- */
  const STAGES = { "view:important": "Important", "view:skipped": "Skipped", "view:pending": "Not sorted", "view:events": "Events", "view:verdicts": "Verdicts", "view:report": "Report" };
  const stateOf = (r) => r.decision === "KEEP" ? "important" : r.decision ? "skipped" : "pending";
  const list = (view, t) => [...NEWS.data.items.values()].filter((r) => (!t || r.ticker === t) && stateOf(r) === view).sort((a, b) => b.published.localeCompare(a.published));
  const eventsOf = (t) => NEWS.data.events.filter((e) => !t || e.ticker === t);
  const verdicts = () => Object.values(NEWS.data.companies).sort((a, b) => newsTileRank(b) - newsTileRank(a) || a.ticker.localeCompare(b.ticker));
  const partial = () => NEWS.data.items.size < NEWS.data.total;
  const heldRow = (t) => POSITIONS.find((p) => p.t === t && p.s > 0);
  const nameOf = (t) => { const h = heldRow(t), c = !h && ((SERVER && SERVER.research && SERVER.research.companies) || []).find((x) => x.ticker === t); const n = h ? h.name : c && c.name; return n && n !== t ? n : ""; };
  const dot = (t) => { const h = heldRow(t); return '<i style="background:' + (h ? h.col : "var(--faint)") + '"' + (h ? "" : ' title="Watched, not held"') + "></i>"; };

  function layout() {
    const d = NEWS.data, seen = new Set([...d.items.values()].map((r) => r.ticker).concat(d.events.map((e) => e.ticker)));
    const cos = (d.ticker ? [d.ticker] : d.tickers).filter((t) => d.ticker || seen.has(t));
    const rank = new Map(cos.map((t) => [t, newsTileRank(d.companies[t], list("important", t).length, list("pending", t).length)]));
    const kept = NEWS.busy ? NEWS.order.filter((t) => cos.includes(t)) : [];
    const rest = cos.filter((t) => !kept.includes(t)).sort((a, b) => rank.get(b) - rank.get(a) || !!heldRow(b) - !!heldRow(a) || a.localeCompare(b));
    NEWS.order = kept.concat(rest);
    return { order: NEWS.order, quiet: d.ticker ? [] : d.tickers.filter((t) => !seen.has(t)) };
  }

  /* ---- small pieces ---- */
  const chipState = (s) => '<span class="nw-src-chip ' + s.state + '" title="' + nwEsc(s.label + ": " + s.text) + '"><i></i>' + nwEsc(s.label) + " <span>" + nwEsc(s.text) + "</span></span>";
  function dots(n) {
    return '<span class="nw-dots" role="img" title="Importance ' + n + ' of 3" aria-label="Importance ' + n + ' of 3">' +
      [1, 2, 3].map((i) => '<i class="' + (i <= n ? "on" : "") + '"></i>').join("") + "</span>";
  }
  const badges = (e) => newsLevelBadges(e).map((b) => '<span class="nw-lv ' + (b.level || "none") + '">' + nwEsc(b.text) + "</span>").join("");
  const toneTag = (label, tone) => '<span class="nw-tone ' + tone + '">' + nwEsc(label) + "</span>";
  const soft = (text) => '<p class="ne-soft">' + nwEsc(text) + "</p>";
  const linkTo = (u, text) => (u = newsSafeUrl(u)) ? '<a href="' + nwEsc(u) + '" target="_blank" rel="noopener noreferrer">' + nwEsc(text) + "</a>" : nwEsc(text);
  const button = (act, text, enabled, primary, why) => '<button type="button" class="btn' + (primary ? " btn-primary" : "") + '" data-act="' + act + '"' +
    (enabled ? "" : " disabled") + (why ? ' title="' + nwEsc(why) + '"' : "") + ">" + nwEsc(text) + "</button>";

  /* ---- one headline: the row, and what unfolds under it ---- */
  function rowHtml(r, open) {
    const kept = r.decision === "KEEP", sorted = !!r.decision, on = open.has("n:" + r.id);
    return '<div class="ne-item' + (on ? " open" : "") + '" data-id="w:n:' + nwEsc(r.id) + '"><button type="button" class="ne-row' + (r.decision === "REJECT" ? " skipped" : "") + '" data-open="n:' + nwEsc(r.id) + '" aria-expanded="' + on + '">' +
      '<span class="t">' + dot(r.ticker) + nwEsc(r.ticker) + '</span><span class="h">' + nwEsc(r.headline) + '</span><span class="s">' + nwEsc(r.source || "") + '</span><span class="d num">' + nwEsc(newsWhen(r.published)) + "</span>" +
      '<span class="c">' + (sorted ? '<span class="nw-tag">' + nwEsc(newsCategory(r.category)) + "</span>" : '<span class="nw-none">not sorted</span>') + "</span>" +
      '<span class="i">' + (kept ? dots(r.importance || 1) : "") + '</span><span class="y">' + nwEsc(sorted ? r.reason || "" : "") + "</span></button>" + (on ? detailHtml(r) : "") + "</div>";
  }

  function detailHtml(r) {
    const kept = r.decision === "KEEP", art = NEWS.art[r.id], loading = art && art.state === "loading", link = newsSafeUrl(r.url);
    return '<div class="ne-det">' + (r.decision ? '<div><div class="nw-lab">' + (kept ? "Why it matters" : "Why it was skipped") + "</div><p>" + nwEsc(r.reason || "no reason given") + '</p><div class="nw-chips"><span class="nw-tag">' + nwEsc(newsCategory(r.category)) + "</span>" +
          (kept ? '<span class="nw-tag imp">' + dots(r.importance || 1) + " importance</span>" : "") + "</div></div>" : soft("Not sorted yet. Press Sort with Claude.")) +
      "<div>" + (r.summary ? '<div class="nw-lab">Summary from the source</div><p>' + nwEsc(r.summary) + "</p>" : "") +
        '<div class="nw-meta">' + nwEsc([r.source, r.host && r.host !== r.source ? r.host : "", newsWhen(r.published)].filter(Boolean).join(" · ")) + "</div></div>" +
      '<div class="nw-actions">' + (link ? '<a class="btn" href="' + nwEsc(link) + '" target="_blank" rel="noopener noreferrer">Open source ↗</a>' : "") +
        '<button type="button" class="btn btn-primary" data-read="' + nwEsc(r.id) + '"' + (loading ? " disabled" : "") + ">" + (loading ? "Fetching…" : "Read the article") + "</button></div>" + articleHtml(art) + "</div>";
  }

  function articleHtml(art) {
    if (!art) return "";
    if (art.state === "loading") return soft("Fetching the page…");
    const d = art.doc;
    if (!d.ok) return '<div class="nw-art bad"><b>Could not read it here.</b> ' + nwEsc(d.message || "The page could not be read.") + "</div>";
    return '<div class="nw-art"><div class="nw-lab">Article text' + (d.host ? " · " + nwEsc(d.host) : "") + "</div>" + newsParagraphs(d.text).map((p) => "<p>" + nwEsc(p) + "</p>").join("") +
      (d.truncated ? soft("The text is cut here. Open the source for the rest.") : "") +
      (d.engine === "plain" ? soft("Read with the simple extractor, because trafilatura is not installed. Menus or captions may be mixed in.") : "") + "</div>";
  }

  const headsHtml = '<div class="ne-heads" aria-hidden="true"><span>Company</span><span>Headline</span><span>Source</span><span>Date</span><span>Category</span><span>Importance</span><span>Reason</span></div>';
  function headlinesHtml(view, open) {
    const rows = list(view, NEWS.ticker), n = NEWS.data.counts[view];
    return rows.length ? (rows.length < n ? '<p class="nw-passline">' + nwEsc("The newest " + rows.length + " of " + n + ". Pick a company to see all of its headlines.") + "</p>" : "") +
      '<div class="ne-list" data-zone="' + view + '">' + headsHtml + rows.map((r) => rowHtml(r, open)).join("") + "</div>" : soft(newsEmptyText(NEWS.data.counts, view));
  }

  /* ---- one event: scores, reasons, sources ---- */
  function eventRow(e, open, withVerdict) {
    const on = open.has("e:" + e.id), a = NEWS.data.companies[e.ticker], reps = e.items.some((i) => i.rep);
    return '<div class="ne-item' + (on ? " open" : "") + '" data-id="w:e:' + nwEsc(e.id) + '"><button type="button" class="ne-row ev' + (e.passes ? "" : " skipped") + '" data-open="e:' + nwEsc(e.id) + '" aria-expanded="' + on + '">' +
      '<span class="t">' + dot(e.ticker) + nwEsc(e.ticker) + '</span><span class="h">' + nwEsc(e.title) + (e.selected ? ' <span class="nw-tag read">read</span>' : "") + '</span><span class="c">' + badges(e) + "</span>" +
      '<span class="s">' + newsPlural(e.item_count, "source") + '</span><span class="d num">' + nwEsc(newsWhen(e.published)) + "</span></button>" +
      (!on ? "" : '<div class="ne-det"><div>' + (e.selected ? '<span class="nw-tag read">goes to analysis</span>' : e.passes ? '<span class="nw-tag warn">over the article limit</span>' : '<span class="nw-tag">stays here, low scores</span>') +
        '<div class="nw-lab">Business</div><p>' + nwEsc(e.business_reason || "no reason given") + '</p><div class="nw-lab">Thesis</div><p>' +
        nwEsc(e.thesis ? e.thesis_reason || "no reason given" : "This company has no thesis profile, so only the business score counts.") + "</p></div>" +
        '<div><div class="nw-lab">Sources' + (reps ? " · the marked ones are downloaded" : "") + '</div><ul class="nw-srcs">' + e.items.map((i) => "<li>" + linkTo(i.url, i.headline) +
          ' <span class="nw-meta">' + nwEsc([i.source, newsWhen(i.published)].filter(Boolean).join(" · ")) + "</span>" + (i.rep ? ' <span class="nw-tag read">download</span>' : "") + "</li>").join("") + "</ul>" +
        (e.item_count > e.items.length ? soft("and " + newsPlural(e.item_count - e.items.length, "more source")) : "") + "</div>" +
        (withVerdict && a ? '<div class="wide">' + verdictHtml(a) + "</div>" : "") + "</div>") + "</div>";
  }
  const passText = () => newsPassLine(NEWS.data.events.length ? NEWS.data.selection : null) || "no event goes on yet";
  function noEvents() {
    const w = NEWS.data.pipeline.weigh;
    return w.todo ? "Nothing is weighed yet. Press Weigh with Claude." : w.events ? "No events here." : "No events yet. Sort the headlines, then press Weigh with Claude.";
  }
  function eventsHtml(open) {
    const es = eventsOf(), vs = verdicts();
    return '<p class="nw-passline">' + nwEsc(passText()) + "</p>" + (vs.length ? '<div class="nw-verdicts" role="group" aria-label="Company verdicts">' + vs.map((a) => { const v = newsVerdict(a.verdict), on = open.has("v:" + a.ticker);
      return '<button type="button" class="nw-vchip ' + v.tone + (on ? " on" : "") + '" data-open="v:' + nwEsc(a.ticker) + '" aria-expanded="' + on + '"><b>' + nwEsc(a.ticker) + "</b> " + nwEsc(v.label) +
        (a.breaks_thesis.close ? ' <span title="Close to what would break the thesis">⚠</span>' : "") + "</button>"; }).join("") + "</div>" +
      vs.filter((a) => open.has("v:" + a.ticker)).map((a) => '<div class="ne-vpanel" data-key="v:' + nwEsc(a.ticker) + '">' + verdictHtml(a) + "</div>").join("") : "") +
      (es.length ? '<div class="ne-list" data-zone="events"><div class="ne-heads ev" aria-hidden="true"><span>Company</span><span>Event</span><span>Scores</span><span>Sources</span><span>Date</span></div>' + es.map((e) => eventRow(e, open, true)).join("") + "</div>" +
        (es.length < NEWS.data.eventsTotal ? soft("The first " + es.length + " of " + NEWS.data.eventsTotal + " events.") : "") : soft(noEvents()));
  }

  /* ---- a company's verdict; each fact links to the articles it rests on ---- */
  const late = (a) => eventsOf(a.ticker).filter((e) => e.selected && !(a.event_ids || []).includes(e.id)).length;
  const labelled = (title, html) => html ? '<div class="nw-lab">' + title + "</div>" + html : "";
  function verdictHtml(a) {
    const v = newsVerdict(a.verdict), ef = newsEffect(a.effect), bt = a.breaks_thesis || {}, more = late(a);
    const bySource = Object.fromEntries((a.sources || []).map((s) => [s.id, s]));
    const cite = (id) => { const s = bySource[id], u = s && newsSafeUrl(s.url); return u ? ' <a class="nw-cite" href="' + nwEsc(u) + '" target="_blank" rel="noopener noreferrer" title="' + nwEsc(s.headline) + '">↗' + nwEsc(s.source || "source") + "</a>" : ""; };
    const cites = (x) => (x.items || []).map(cite).join(""), points = (rows) => (rows || []).length ? '<ul class="nw-facts">' + rows.map((x) => "<li>" + nwEsc(x.text) + cites(x) + "</li>").join("") + "</ul>" : "";
    return '<div class="ne-verdict"><div class="nw-lab">Verdict for ' + nwEsc(a.ticker) + " · " + nwEsc(newsWhen(a.generated_at)) + '</div><div class="nw-chips">' + toneTag(v.label, v.tone) + toneTag("Effect: " + ef.label, ef.tone) +
      '<span class="nw-tag' + (a.basis === "headline_only" ? " warn" : "") + '">' + nwEsc(newsBasisLabel(a.basis)) + "</span>" + (a.has_thesis ? "" : '<span class="nw-tag">No thesis profile</span>') + "</div>" +
      "<p>" + nwEsc(a.summary) + "</p>" + (more ? soft(newsPlural(more, "newer event") + " not in this verdict yet. Press Analyze with Claude.") : "") +
      (bt.close ? '<div class="nw-break"><b>Close to what would break the thesis</b>' + (bt.condition ? ": " + nwEsc(bt.condition) : "") + "</div>" : "") +
      labelled("What happened", (a.events || []).map((e) => { const c = newsCertainty(e.certainty); return '<section class="nw-ev"><h4>' + nwEsc(e.title) + " " + toneTag(c.label, c.tone) + "</h4><p>" + nwEsc(e.what) + cites(e) + "</p>" +
        (e.business ? "<p><b>For the business.</b> " + nwEsc(e.business) + "</p>" : "") + (e.thesis ? "<p><b>For the thesis.</b> " + nwEsc(e.thesis) + "</p>" : "") + "</section>"; }).join("")) +
      labelled("The thesis, pillar by pillar", (a.pillars || []).length ? '<ul class="nw-pillars">' + a.pillars.map((x) => { const k = newsPillar(x.effect); return "<li>" + toneTag(k.label, k.tone) + "<div><b>" + nwEsc(x.title) + "</b>" + (x.why ? "<br>" + nwEsc(x.why) : "") + cites(x) + "</div></li>"; }).join("") + "</ul>" : "") +
      labelled("What speaks against this verdict", points(a.against)) +
      (a.events ? labelled("Key figures", points(a.facts)) : points(a.facts)) +
      labelled("What the sources do not say", points((a.unknown || []).map((text) => ({ text })))) +
      labelled("Watch", a.watch ? "<p>" + nwEsc(a.watch) + "</p>" : "") +
      labelled("To check next", points((a.checkpoints || []).map((x) => ({ text: (x.when ? x.when + ": " : "") + x.what + (x.why ? ". " + x.why : "") })))) + "</div>";
  }

  /* everything about one company: in its window, or in the page when the filter is on it */
  function companyHtml(t, open) {
    const a = NEWS.data.companies[t], es = eventsOf(t), groups = ["pending", "important", "skipped"].map((s) => [s, list(s, t)]);
    const state = newsCompanyState({ events: es, pending: groups[0][1].length, important: groups[1][1].length, skipped: groups[2][1].length, busy: NEWS.busy });
    return (a ? verdictHtml(a) : soft(state)) + (es.length ? '<div class="nw-lab">Events · ' + es.length + '</div><div class="ne-list" data-zone="events">' + es.map((e) => eventRow(e, open)).join("") + "</div>" : "") +
      groups.map(([s, rows]) => rows.length ? '<div class="nw-lab">' + STAGES["view:" + s] + " · " + rows.length + '</div><div class="ne-list" data-zone="' + s + '">' + rows.map((r) => rowHtml(r, open)).join("") + "</div>" : "").join("");
  }

  /* ---- the report ---- */
  function reportBar(most) {
    const p = NEWS.data.pipeline, R = NEWS.reports, waiting = p.analyze.companies, at = R.list.findIndex((r) => r.key === R.key);
    const shown = R.list.filter((r, i) => i < most || i === at);
    return '<div class="nw-rep-bar"><select class="period-select" data-sel="scope" aria-label="Report period"><option value="week"' + (R.scope === "week" ? " selected" : "") + '>Last 7 days</option><option value="day"' + (R.scope === "day" ? " selected" : "") + ">Today</option></select>" +
      button("write-report", NEWS.busy === "report" ? "Writing…" : "Write report", !NEWS.busy && p.report.ready > 0 && !waiting, true, "One Claude call (Sonnet) on the finished company analyses, which are then added in full. It uses your subscription limit.") +
      '<span class="nw-meta">' + nwEsc(newsPlural(p.report.ready, "company", "companies") + " analysed" + (waiting ? " · " + waiting + " still waiting for Analyze" : "") + (NEWS.ticker ? " · a report always covers every company" : "")) + "</span></div>" +
      (R.list.length ? '<div class="nw-pills" role="group" aria-label="Earlier reports">' + shown.map((r) => '<button type="button" class="nw-pill" data-report="' + nwEsc(r.key) + '" aria-pressed="' + (R.key === r.key) + '">' +
        nwEsc(r.scope_label + " · " + r.date) + ' <span class="num">' + nwEsc(r.count) + "</span></button>").join("") + (shown.length < R.list.length ? '<button type="button" class="linklike" data-tile="view:report">' + (R.list.length - shown.length) + " more</button>" : "") + "</div>" : "");
  }
  const noReport = () => soft(NEWS.busy === "report" ? "Claude is writing the report…" : NEWS.reports.key && !NEWS.reports.doc ? "Opening the report…" : NEWS.data.pipeline.report.ready ? "Choose a period and press Write report." : "Nothing is analysed yet. Press Analyze with Claude first.");
  function reportHtml() {
    const d = NEWS.reports.doc, note = NEWS.note && NEWS.note.at === "report" ? noteHtml(NEWS.note) : "";
    if (!d) return reportBar(99) + note + noReport();
    const md = typeof window.analystMarkdown === "function" ? window.analystMarkdown(newsLinkRefs(d.text, d.refs)) : newsParagraphs(d.text).map((x) => "<p>" + nwEsc(x) + "</p>").join("");
    const refs = Object.entries(d.refs || {}).sort((a, b) => a[0] - b[0]), cos = newsReportCompanies(d.text);
    return reportBar(99) + note + '<div class="nw-rep-meta">' + nwEsc([d.scope_label, d.date, newsPlural(d.count, "company", "companies"), d.headline_only ? d.headline_only + " from headlines only" : "", (d.short || []).length ? d.short.length + " with a short chapter" : "", "written by " + (d.model || "Claude")].filter(Boolean).join(" · ")) + "</div>" +
      (cos.length ? '<div class="nw-pills nw-jumps" role="group" aria-label="Go to a company">' + cos.map((t) => '<button type="button" class="nw-pill" data-jump="' + nwEsc(t) + '">' + nwEsc(t) + "</button>").join("") + "</div>" : "") +
      '<div class="nw-md">' + md + "</div>" + (refs.length ? '<details class="nw-refs"' + (NEWS.reports.refs ? " open" : "") + '><summary data-key="refs">Sources (' + refs.length + ")</summary><ol>" + refs.map(([k, r]) => '<li value="' + nwEsc(k) + '">' + nwEsc(r.ticker) + " · " + linkTo(r.url, r.headline) +
        ' <span class="nw-meta">' + nwEsc(r.source || "") + "</span>" + (r.basis === "headline_only" ? ' <span class="nw-tag warn">headline only</span>' : "") + "</li>").join("") + "</ol></details>" : "");
  }

  /* ---- the steps: Refresh, Sort, Weigh, Analyze, Report ---- */
  function steps() {
    const d = NEWS.data, p = d.pipeline, c = d.counts, busy = NEWS.busy, stopping = NEWS.stop, g = newsGates(p, NEWS), est = newsAnalyzeEstimate(p.analyze);
    const total = c.important + c.skipped + c.pending, anyone = d.tickers.length > 0, weighed = d.events.reduce((a, e) => a + e.item_count, 0);
    const run = (kind, idle, left) => busy === kind ? (stopping ? "Stopping…" : "Stop" + (left ? " (" + left + " left)" : "")) : idle;
    const n = (x) => x ? " (" + x + ")" : "", stuck = (x) => x ? " · " + newsPlural(x, "headline") + " skipped by the model, not asked again" : "";
    const done = (yes, open) => yes ? "done" : open ? "todo" : "off";
    const missing = (x, what) => newsPlural(x, "headline") + " " + what;
    return [
      { key: "refresh", state: d.fetched_at ? "done" : "todo", share: d.fetched_at ? 1 : 0, title: "Refresh news", info: d.fetched_at ? "Refreshed " + newsAgo(d.fetched_at) : "not refreshed yet", lock: anyone ? "" : "No companies to follow yet.",
        buttons: button("refresh", busy === "refresh" ? "Refreshing…" : "Refresh news", !busy && anyone, false) },
      { key: "sort", state: done(total > 0 && !p.sort.todo, true), share: total ? 1 - c.pending / total : 0, title: "Sort",
        info: (p.sort.todo ? newsPlural(p.sort.todo, "headline") + " to sort" + (p.sort.week_todo !== undefined && p.sort.week_todo !== p.sort.todo ? " (" + p.sort.week_todo + " from the last 7 days)" : "") : total ? "all sorted" : "nothing yet") + stuck(p.sort.stuck),
        buttons: button("sort", run("sort", "Sort with Claude" + n(p.sort.todo), p.sort.todo), busy === "sort" ? !stopping : !busy && p.sort.todo > 0, true,
          "Claude reads titles and summaries only (Haiku) and keeps or skips each one. It keeps going until everything is sorted or you press Stop.") },
      { key: "weigh", state: done(!p.weigh.todo && p.weigh.events > 0, g.weighOpen), share: weighed + p.weigh.todo ? weighed / (weighed + p.weigh.todo) : 0, title: "Weigh",
        info: (p.weigh.todo ? newsPlural(p.weigh.todo, "headline") + " to weigh · about " + newsPlural(p.weigh.calls, "Haiku call") : newsPlural(p.weigh.events, "event") + " this week") + stuck(p.weigh.stuck),
        lock: !g.weighOpen ? (p.weigh.todo || !p.weigh.events ? "Sort this week's headlines first." : "") : g.weighAnyway ? missing(g.weekTodo, "from this week " + (g.weekTodo === 1 ? "is" : "are") + " still not sorted and will be missing from the events.") : "",
        buttons: button("weigh", run("weigh", (g.weighAnyway ? "Weigh anyway" : "Weigh with Claude") + n(p.weigh.todo), p.weigh.todo), busy === "weigh" ? !stopping : !busy && g.weighOpen && p.weigh.todo > 0, true,
          "Groups duplicate stories into events and scores each against the business and the thesis, on titles and summaries only (Haiku).") },
      { key: "analyze", state: done(p.report.ready > 0 && !p.analyze.companies, g.analyzeOpen && p.weigh.events > 0), share: p.report.ready + p.analyze.companies ? p.report.ready / (p.report.ready + p.analyze.companies) : 0, title: "Analyze, then report",
        info: newsPassLine(p.analyze.passes ? p.analyze : null) || "no event goes on yet",
        lock: !g.analyzeOpen ? "Weigh the headlines first." : g.analyzeAnyway && p.analyze.companies ? missing(p.weigh.todo, (p.weigh.todo === 1 ? "was not weighed, so its event is" : "were not weighed, so their events are") + " missing from this analysis.") : "",
        buttons: button("analyze", busy === "analyze" ? run("analyze", "", p.analyze.companies) : g.analyzeAnyway && p.analyze.companies ? "Analyze anyway (" + p.weigh.todo + " not weighed)" : "Analyze with Claude" + n(p.analyze.companies),
          busy === "analyze" ? !stopping : !busy && g.analyzeOpen && p.analyze.companies > 0, true, est.companies ? est.text : "") +
          '<button type="button" class="btn" data-tile="view:report" aria-haspopup="dialog">Report</button>' },
    ].map((s, i) => ({ ...s, n: i + 1, lock: s.state === "done" ? "" : s.lock || "" }));
  }
  const stepHtml = (s) => '<span class="nw-n">' + s.n + '</span><div class="nw-step-body"><b>' + s.title + '</b><span class="nw-step-info">' + nwEsc(s.info) + "</span>" + (s.lock ? '<span class="ne-lock">' + nwEsc(s.lock) + "</span>" : "") + "</div>" +
    '<i class="ne-track"><b data-bar="' + s.key + '" data-w="' + s.share.toFixed(4) + '"></b></i><div class="ne-btns">' + s.buttons + "</div>";

  function confirmHtml() {
    if (!NEWS.confirm) return "";
    const est = newsAnalyzeEstimate(NEWS.data.pipeline.analyze);
    return '<div class="nw-confirm" role="alertdialog" aria-label="Confirm analysis"><div><b>Analyze ' + newsPlural(est.companies, "company", "companies") + "?</b> " + nwEsc(est.text) + "</div>" +
      '<div class="ne-btns">' + button("analyze-go", "Start", true, true) + button("confirm-cancel", "Cancel", true, false) + "</div></div>";
  }
  const noteHtml = (n) => '<div class="nw-note ' + n.kind + '">' + nwEsc(n.text) + "</div>";
  function msgsHtml() {
    const remind = newsReminder(NEWS.data.pipeline.report);
    return (remind ? '<div class="nw-remind">' + nwEsc(remind) + ". The weekly routine is the steps above, in order.</div>" : "") + (NEWS.error ? noteHtml({ kind: "bad", text: NEWS.error }) : "") + (NEWS.note ? noteHtml(NEWS.note) : "");
  }

  /* ---- the tiles ---- */
  const chip = (r) => '<button type="button" class="ne5-n ' + ({ important: "kept", skipped: "skip", pending: "wait" })[stateOf(r)] + '" data-id="n:' + nwEsc(r.id) + '" data-open="n:' + nwEsc(r.id) + '" aria-haspopup="dialog">' + dot(r.ticker) + "<b>" + nwEsc(r.ticker) + "</b><span>" + nwEsc(r.headline) + "</span>" +
    (r.decision === "KEEP" ? dots(r.importance || 1) : "<em>" + (r.decision ? "skipped" : "not sorted") + "</em>") + "</button>";
  const eventBox = (e) => '<button type="button" class="ne5-e' + (e.passes ? "" : " low") + '" data-id="e:' + nwEsc(e.id) + '" data-open="e:' + nwEsc(e.id) + '" aria-haspopup="dialog"><span><b>' + nwEsc(e.ticker) + "</b> " + nwEsc(e.title) + '</span><span class="nw-chips">' + badges(e) +
    (e.selected ? '<span class="nw-tag read">read</span>' : "") + "</span></button>";
  const verdictBox = (a, named) => { const v = newsVerdict(a.verdict), more = late(a); return '<button type="button" class="ne5-v ' + v.tone + '" data-id="v:' + nwEsc(a.ticker) + '" data-open="v:' + nwEsc(a.ticker) + '" aria-haspopup="dialog"><strong>' + (named ? nwEsc(a.ticker) + ": " : "") + nwEsc(v.label) + "</strong><span>" + nwEsc(a.summary) + "</span>" +
    (a.breaks_thesis.close ? "<em>Close to what would break the thesis</em>" : "") + "<small>" + nwEsc(newsWhen(a.generated_at) + (a.basis === "full_text" ? "" : " · " + newsBasisLabel(a.basis).toLowerCase()) + (more ? " · " + newsPlural(more, "newer event") + " not in it yet" : "")) + "</small></button>"; };
  const more = (key, n) => n > 0 ? '<button type="button" class="linklike ne5-more" data-tile="' + nwEsc(key) + '" aria-haspopup="dialog">' + (partial() ? "Show all" : n + " more") + "</button>" : "";

  function tile(key, span, title, body, n) {
    return { key, span, html: "<header><h3>" + title + "</h3>" + (n === undefined ? "" : '<span class="num" data-n="t' + key + '">' + n + "</span>") +
      (/^(co|view):/.test(key) && key !== "co:" + NEWS.ticker ? '<button type="button" class="ne5-x" data-tile="' + nwEsc(key) + '" aria-haspopup="dialog" aria-label="Open ' + nwEsc(STAGES[key] || key.slice(3)) + ' in full"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 2.5h4v4M13.5 2.5l-5 5M6.5 13.5h-4v-4M2.5 13.5l5-5"/></svg></button>' : "") + "</header>" + body };
  }
  function reportTile() {
    const d = NEWS.reports.doc, gist = d ? newsReportGist(d.text) : [];
    return tile("view:report", 12, "Report", reportBar(4) + (d ? '<ul class="ne5-gist">' + gist.map((x) => "<li>" + nwEsc(x) + "</li>").join("") + "</ul>" : noReport()));
  }
  function companyTile(t, span) {
    const name = nameOf(t), title = dot(t) + nwEsc(t) + (name ? " <small>" + nwEsc(name) + "</small>" : "");
    if (NEWS.ticker) return tile("co:" + t, 12, title, '<div data-inline="1">' + companyHtml(t, NEWS.open) + "</div>");
    const a = NEWS.data.companies[t], es = eventsOf(t), groups = ["pending", "important", "skipped"].map((s) => list(s, t)), all = groups.flat();
    const shown = newsPick(...groups, span === 4 ? 5 : 6), few = es.length > 3 ? es.slice(0, 2) : es;
    return tile("co:" + t, span, title, (a ? verdictBox(a) : '<p class="ne5-no">' + nwEsc(newsCompanyState({ events: es, pending: groups[0].length, important: groups[1].length, skipped: groups[2].length, busy: NEWS.busy })) + "</p>") +
      (a && a.watch ? '<p class="ne5-w"><b>Watch</b> ' + nwEsc(a.watch) + "</p>" : "") + few.map(eventBox).join("") + (few.length < es.length ? '<button type="button" class="linklike ne5-more" data-tile="co:' + nwEsc(t) + '">' + newsPlural(es.length - few.length, "more event") + "</button>" : "") +
      '<div class="ne5-ns">' + shown.map(chip).join("") + (shown.length < all.length ? more("co:" + t, all.length - shown.length) : "") + "</div>");
  }
  function stageTile(view, span) {
    const rows = list(view), room = rows.length === 9 ? 9 : 8, n = NEWS.data.counts[view];
    return tile("view:" + view, span, STAGES["view:" + view], '<div class="ne5-ns">' + (rows.slice(0, room).map(chip).join("") || soft(newsEmptyText(NEWS.data.counts, view))) + more("view:" + view, n - Math.min(room, rows.length)) + "</div>", n);
  }
  function tiles() {
    const d = NEWS.data, report = NEWS.reports.list.length || d.pipeline.report.ready || NEWS.busy === "report" ? [reportTile()] : [];
    if (NEWS.by === "stage") {
      const es = eventsOf(), vs = verdicts();
      return [stageTile("pending", 3), stageTile("important", 6), stageTile("skipped", 3),
        tile("view:events", 7, "Events", soft(passText()) + (es.slice(0, 6).map(eventBox).join("") || soft(noEvents())) + more("view:events", es.length - 6), es.length),
        tile("view:verdicts", 5, "Verdicts", vs.slice(0, 5).map((a) => verdictBox(a, true)).join("") + (vs.length ? "" : soft("Nothing is analysed yet. Press Analyze with Claude first.")) + more("view:verdicts", vs.length - 5), vs.length), ...report];
    }
    const { order, quiet } = layout(), spans = newsSpans(order.length), out = order.map((t, i) => companyTile(t, spans[i]));
    if (order.length % 2) out[order.length - 1].cls = "last";                     // two in a row on a narrower screen: the odd one fills its row
    if (quiet.length) out.push(tile("quiet", 12, d.fetched_at ? "No news" : "No news yet",
      (order.length ? "" : soft((d.fetched_at ? "The last refresh found nothing about these companies." : "Press Refresh news to fetch the last week of headlines and filings about these companies.") +
        (d.has_finnhub_key ? "" : " Finnhub needs a key: set FINNHUB_API_KEY in the environment and restart the app. Until then only SEC filings are fetched."))) +
      '<div class="ne5-quiet">' + quiet.map((t) => "<span>" + dot(t) + "<b>" + nwEsc(t) + "</b> " + nwEsc(nameOf(t)) + "</span>").join("") + "</div>", quiet.length));
    if (!d.tickers.length) out.push(tile("quiet", 12, "No companies to follow yet", soft("News is collected for the companies you hold and the ones you research. Record a purchase with Buy…, or press Add company….")));
    return out.concat(report);
  }

  /* ---- drawing: only what changed is replaced, so an open list, a scroll or a selected text survives a quiet load ---- */
  function put(el, html) { if (el._html === html) return; el._html = html; el.innerHTML = html; }
  const KEYS = ["act", "tile", "open", "report", "read", "sel", "by", "key"];
  function focusKey() {
    const a = document.activeElement, home = a && a.closest && (win && win.root.contains(a) ? win.root : panel.contains(a) ? panel : null);
    if (!home) return null;
    const own = KEYS.filter((k) => a.dataset[k]).map((k) => "[data-" + k + '="' + CSS.escape(a.dataset[k]) + '"]').join("") || (a.getAttribute("href") ? '[href="' + CSS.escape(a.getAttribute("href")) + '"]' : "");
    const zone = a.closest("[data-zone]"), box = a.closest("[data-tilekey]");
    return own && { a, home, paths: [zone && '[data-zone="' + zone.dataset.zone + '"] ' + own, box && '[data-tilekey="' + CSS.escape(box.dataset.tilekey) + '"] ' + own, own].filter(Boolean) };
  }
  function refocus(k) {
    if (!k || document.activeElement === k.a) return;
    const to = k.a.isConnected ? k.a : k.paths.map((p) => k.home.querySelector(p)).find(Boolean);
    if (to) to.focus({ preventScroll: true });
  }

  function build() {
    panel.innerHTML = '<div class="s-events"><section class="card ne-top"><div class="nw-head"><div><h2 class="nw-title">News and events</h2><div class="nw-sub" data-r="sub"></div></div><div class="nw-controls"><span data-r="pick"></span>' +
      '<span class="viz-seg" role="group" aria-label="Tiles"><button type="button" data-by="co">By company</button><button type="button" data-by="stage">By stage</button></span><span data-r="all"></span></div></div>' +
      '<ol class="ne5-steps">' + "<li></li>".repeat(4) + '</ol><div class="ne5-views"><span class="nw-seg" role="group" aria-label="Open a list in full" data-r="seg"></span></div>' +
      '<div data-r="confirm"></div><div data-r="msgs" role="status"></div><div class="nw-status" data-r="foot"></div></section><div class="ne5-grid"></div></div>';
  }
  function patch() {
    const d = NEWS.data, at = (r) => panel.querySelector('[data-r="' + r + '"]'), c = d.counts, chain = NEWS.chain;
    put(at("sub"), nwEsc(newsCountsLine(c)));
    put(at("pick"), '<select class="period-select" data-sel="ticker" aria-label="Company"><option value="">All companies</option>' + [...d.tickers].sort().map((t) => '<option value="' + nwEsc(t) + '">' + nwEsc(t) + "</option>").join("") + "</select>");
    at("pick").firstChild.value = NEWS.ticker;
    panel.querySelectorAll("[data-by]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.by === NEWS.by));
    put(at("all"), button("all", chain ? (chain.stopped ? "Stopping…" : "Stop all") : "Analyze everything and report", chain ? !chain.stopped : !NEWS.busy && d.tickers.length > 0, !chain,
      "Refresh, Sort, Weigh, Analyze and write the report for all companies. No further questions; it uses your subscription limit."));
    const lis = panel.querySelectorAll(".ne5-steps > li");
    steps().forEach((s, i) => { lis[i].className = s.state + (NEWS.busy === s.key || (s.key === "analyze" && NEWS.busy === "report") ? " run" : ""); put(lis[i], stepHtml(s)); });
    put(at("seg"), [["important", c.important], ["skipped", c.skipped], ["pending", c.pending], ["events", d.events.length], ["report"]].map(([v, n]) => '<button type="button" data-tile="view:' + v + '" aria-haspopup="dialog">' + STAGES["view:" + v] + (n === undefined ? "" : ' <span class="num" data-n="' + v + '">' + n + "</span>") + "</button>").join(""));
    put(at("confirm"), confirmHtml());
    put(at("msgs"), msgsHtml());
    put(at("foot"), '<span class="nw-last">' + nwEsc(d.fetched_at ? "Refreshed " + newsAgo(d.fetched_at) : "Not refreshed yet") + "</span>" + newsSourceStates(d.sources, d.has_finnhub_key).map(chipState).join(""));
    const grid = panel.querySelector(".ne5-grid"), old = new Map([...grid.children].map((el) => [el.dataset.tilekey, el]));
    let spot = grid.firstElementChild;
    for (const t of tiles()) {
      let el = old.get(t.key); old.delete(t.key);
      if (!el) { el = document.createElement("section"); el.dataset.tilekey = t.key; el.dataset.id = "t:" + t.key; }
      el.className = "card ne5-tile" + (t.cls ? " " + t.cls : ""); el.style.setProperty("--span", t.span); el.dataset.span = t.span;
      put(el, t.html);
      if (el === spot) spot = spot.nextElementSibling; else grid.insertBefore(el, spot);
    }
    old.forEach((el) => el.remove());
  }

  /* FLIP that understands nesting: a headline inside a tile moves once, not twice. `from(id)` gives a new element the place it comes
     from; what is off screen before and after is left alone. */
  function morph(root, render, from) {
    const before = new Map(), all = () => root.querySelectorAll("[data-id]"), seen = (r) => r.width && r.bottom > 0 && r.top < innerHeight;
    if (!NW.calm()) all().forEach((e) => { const r = e.getBoundingClientRect(); if (r.width) before.set(e.dataset.id, r); });
    render();
    if (NW.calm() || !before.size) return;
    const moved = new Map(); let fresh = 0;
    const now = [...all()].map((el) => [el, el.getBoundingClientRect()]);         // measured before anything is animated
    for (const [el, r] of now) {
      const up = el.parentElement.closest("[data-id]"), p = (up && moved.get(up)) || [0, 0], was = before.get(el.dataset.id) || (from && from(el.dataset.id));
      if (!was) { moved.set(el, p); if (seen(r)) NW.play(el, [{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], { duration: 450, delay: 120 + Math.min(fresh++ * 35, 700) }); continue; }
      const d = [was.left - r.left, was.top - r.top]; moved.set(el, d);
      const x = d[0] - p[0], y = d[1] - p[1];
      if ((Math.abs(x) >= 2 || Math.abs(y) >= 2) && (seen(was) || seen(r))) NW.play(el, [{ transform: "translate(" + x + "px," + y + "px)" }, { transform: "none" }], { duration: 700, easing: NW.EASE.inout });
    }
  }
  const boxOf = (sel) => { const el = panel.querySelector(sel); return el && el.getBoundingClientRect(); };
  function origin(fx, id) {                 // where a piece that a step has just made comes out of
    const kind = id[0], key = id.slice(2), d = NEWS.data;
    if (fx.kind === "refresh" && kind === "n") return boxOf('[data-act="refresh"]');
    if (fx.kind === "weigh" && kind === "e") { const e = d.events.find((x) => x.id === key); return e && e.items[0] && boxOf('[data-id="n:' + CSS.escape(e.items[0].id) + '"]'); }
    if (fx.kind === "analyze" && kind === "v") { const e = d.events.find((x) => x.ticker === key && x.selected); return e && boxOf('[data-id="e:' + CSS.escape(e.id) + '"]'); }
    return null;
  }

  const was = {};          // the last bar widths and counts, so only a change moves
  function touch(first) {
    panel.querySelectorAll("[data-bar]").forEach((b) => { const k = "b" + b.dataset.bar, to = +b.dataset.w, from = was[k] || 0; was[k] = to; b.style.width = to * 100 + "%";
      if (from !== to) NW.play(b, [{ width: from * 100 + "%" }, { width: to * 100 + "%" }], { duration: 750, easing: NW.EASE.inout }); });
    panel.querySelectorAll("[data-n]").forEach((b) => { const k = "n" + b.dataset.n, v = b.textContent, from = was[k]; was[k] = v; if (!first && from !== undefined && from !== v) NW.play(b, [{ transform: "scale(1.7)" }, { transform: "none" }], { duration: 420, easing: NW.EASE.back }); });
  }

  let built = false;
  function draw(fx = {}) {
    if (!NEWS.data) { panel.innerHTML = '<section class="card s-events ne-wait"><p class="nw-empty">' + nwEsc(NEWS.error || "Loading the news…") + "</p>" + (NEWS.error ? button("reload", "Try again", true, false) : "") + "</section>"; return; }
    const first = !built, k = focusKey();
    if (first) { build(); built = true; }
    if (first || panel.hidden) patch(); else morph(panel.querySelector(".ne5-grid"), patch, (id) => origin(fx, id));
    if (win) morph(win.root, () => put(win.body, live(win.key, win.open)));
    touch(first); refocus(k);
    if (fx.kind === "open" && fx.key) {
      const at = [...(win ? win.root : panel).querySelectorAll(".ne-item.open > [data-open], [data-key]")].find((x) => (x.dataset.key || x.dataset.open) === fx.key), el = at && (at.dataset.key ? at : at.nextElementSibling);
      if (el) NW.play(el, [{ opacity: 0, clipPath: "inset(0 0 100% 0)" }, { opacity: 1, clipPath: "inset(0 0 0 0)" }], { duration: 500 });
    }
    if (first) NW.enter(panel.querySelectorAll(".ne-top, .ne5-tile"), { gap: 70 });
  }

  /* ---- a tile grown into a window; it keeps showing the newest data while a step runs ---- */
  let win = null;          // {key, open: rows unfolded in it, root, body, close}
  function live(key, open) {
    if (key.startsWith("co:")) return companyHtml(key.slice(3), open);
    if (key === "view:report") return reportHtml();
    if (key === "view:events") return eventsHtml(open);
    if (key === "view:verdicts") return verdicts().map((a) => '<div class="ne-vpanel">' + verdictHtml(a) + "</div>").join("") || soft("Nothing is analysed yet. Press Analyze with Claude first.");
    return headlinesHtml(key.slice(5), open);
  }
  function openTile(key, from, openKey) {
    if (win) return;
    const sel = from && KEYS.filter((k) => from.dataset[k]).map((k) => "[data-" + k + '="' + CSS.escape(from.dataset[k]) + '"]').join("");
    const find = () => panel.querySelector('[data-tilekey="' + CSS.escape(key) + '"]') || (sel && panel.querySelector(sel)) || null;
    const start = { get isConnected() { return !!find(); }, getBoundingClientRect: () => find().getBoundingClientRect(), animate: (...a) => find().animate(...a) };     // the tile is looked up again on the way back: it may have been redrawn
    const t = key.startsWith("co:") ? key.slice(3) : "", open = new Set(openKey ? [openKey] : []), html = live(key, open), name = t && nameOf(t);
    const m = NW.modal(start, t ? t + (name ? " · " + name : "") : STAGES[key], '<div data-live="1">' + html + "</div>", { cls: "mw-events", onClose: () => {
      win = null;
      if (document.activeElement === document.body && !panel.hidden) { const b = (sel && panel.querySelector(sel)) || panel.querySelector('[data-tile="' + CSS.escape(key) + '"]'); if (b) b.focus({ preventScroll: true }); }
    } });
    win = { key, open, root: m.win, body: m.win.querySelector("[data-live]"), close: m.close };
    win.body._html = html;
    wire(m.win);
    const row = openKey && m.win.querySelector(".ne-item.open");
    if (row) m.win.scrollTop = Math.max(0, row.offsetTop - 90);
    if (t && partial()) load();             // the page holds only the newest headlines: bring all of this company's
  }

  /* ---- clicks, in the page and in its window ---- */
  function wire(root) {
    root.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b || !root.contains(b)) return;
      const d = b.dataset;
      if (d.by) { NEWS.by = d.by; return draw({ kind: "by" }); }
      if (d.act) return doAct(d.act);
      if (d.report) return openReport(d.report);
      if (d.jump) {
        const at = [...root.querySelectorAll(".nw-md h4")].find((h) => h.textContent.startsWith(d.jump + " — "));
        if (at) { at.tabIndex = -1; at.focus({ preventScroll: true }); at.scrollIntoView({ block: "start", behavior: NW.calm() ? "auto" : "smooth" }); }
        return;
      }
      if (d.read) return read(d.read);
      if (d.tile) return openTile(d.tile, b);
      if (!d.open) return;
      const inWin = win && root === win.root, box = b.closest("[data-tilekey]");
      if (!inWin && !b.closest("[data-inline]")) return openTile(box.dataset.tilekey, b, d.open);
      const open = inWin ? win.open : NEWS.open, on = !open.has(d.open);
      if (on) open.add(d.open); else open.delete(d.open);
      draw({ kind: "open", key: on ? d.open : "" });
    });
    root.addEventListener("change", (e) => {
      if (e.target.dataset.sel === "ticker") { NEWS.ticker = e.target.value; NEWS.confirm = false; NEWS.open.clear(); load({ kind: "filter" }); }
      if (e.target.dataset.sel === "scope") { NEWS.reports.scope = e.target.value; draw(); }
    });
    root.addEventListener("toggle", (e) => { if (e.target.matches(".nw-refs")) NEWS.reports.refs = e.target.open; }, true);
  }
  wire(panel);

  function doAct(act) {
    if (act === "reload") { NEWS.error = ""; draw(); return load(); }
    if (NEWS.chain) {
      if (act === "all" || act === NEWS.busy) { NEWS.chain.stopped = NEWS.stop = true; return draw(); }
      return;                                                                      // the run owns the steps
    }
    if (act === "all") return runAll();
    if (act === "refresh") return refresh();
    if (act === "sort") return sort();
    if (act === "weigh") return runLoop("weigh");
    if (act === "analyze") {
      if (NEWS.busy === "analyze") return runLoop("analyze");
      NEWS.confirm = true; draw();
      return panel.querySelector('[data-act="analyze-go"]').focus();
    }
    if (act === "analyze-go") return runLoop("analyze");
    if (act === "confirm-cancel") { NEWS.confirm = false; draw(); return panel.querySelector('[data-act="analyze"]').focus(); }
    if (act === "write-report") return writeReport();
  }

  const say = (kind, text) => (NEWS.note = { kind, text, at: NEWS.busy });

  async function refresh() {
    if (NEWS.busy) return;
    NEWS.busy = "refresh";
    say("info", "Fetching headlines from Finnhub and the SEC. This can take up to a minute, or a few when Claude searches for a company they do not cover.");
    draw();
    let note;
    try {
      const r = await api("/api/news/refresh", {});
      note = say("ok", r.added ? newsPlural(r.added, "new headline") + "." : "Nothing new since the last refresh.");
    } catch (err) {
      note = say("bad", err.message || "The refresh failed.");
    }
    NEWS.busy = "";
    invalidate();
    await load({ kind: "refresh" });
    loadOverview();
    return note;
  }

  /* One press sorts the whole queue: the server takes up to 120 headlines per call, so this
     asks again until nothing is left, it stops making progress, an error comes back, or
     you press Stop (which finishes the batch in hand first). The company chosen in the filter
     is the company sorted: the request always says which, or "" for all. */
  async function sort(ticker = NEWS.ticker) {
    if (NEWS.busy === "sort") { NEWS.stop = true; draw(); return; }
    if (NEWS.busy) return;
    NEWS.busy = "sort"; NEWS.stop = false;
    let res;
    try {
      res = await newsRunRounds((exclude) => api("/api/news/classify", { ticker, exclude }), {
        field: "classified", rounds: 40, stopped: () => NEWS.stop,
        before: (o) => { say("info", "Claude is sorting" + (o.total ? " (" + o.total + " done so far)" : "") + ". You can keep reading; Stop ends it after the current batch."); draw(); },
        after: async () => { invalidate(); await load({ kind: "sort" }); },        // the tiles and counts fill in as each round finishes
      });
    } catch (err) {
      res = { total: 0, missed: 0, left: null, failure: err.message || "Sorting failed.", stalled: false };     // e.g. "run `claude auth login`"
    }
    const bits = [res.total + " sorted"];
    if (res.missed) bits.push(res.missed + " skipped by the model, asked again up to three times");
    if (res.left) bits.push(res.left + " still waiting");
    NEWS.sortStalled = !!res.stalled || !!res.failure;           // whatever is left must not hold up Weigh for ever
    const note = res.failure ? say("bad", bits.join(", ") + ". Stopped: " + res.failure) : say("ok", bits.join(", ") + (NEWS.stop ? ". Stopped by you." : "."));
    NEWS.busy = ""; NEWS.stop = false;
    invalidate();
    await load({ kind: "sort" });
    loadOverview();
    return note;
  }

  /* Weigh and Analyze run like Sort: one press, request after request until nothing runnable is left,
     no progress is made, an error comes back, or you press Stop (the request in hand finishes first).
     A company the server reports as failed is left out of the following requests of the same press. */
  const LOOPS = {
    weigh: { path: "/api/news/weigh", field: "weighed", doing: "Claude is weighing the headlines", done: (n) => n + " weighed", rounds: 60 },
    analyze: { path: "/api/news/analyze", field: "analyzed", doing: "Claude is downloading and reading the articles", done: (n) => newsPlural(n, "company", "companies") + " done", rounds: 40 },
  };
  async function runLoop(kind, ticker = NEWS.ticker) {     // the company shown when the button was pressed, whatever is picked later
    if (NEWS.busy === kind) { NEWS.stop = true; draw(); return; }
    if (NEWS.busy) return;
    const L = LOOPS[kind];
    NEWS.busy = kind; NEWS.stop = false; NEWS.confirm = false;
    let res;
    try {
      res = await newsRunRounds((exclude) => api(L.path, { ticker, exclude }), {
        field: L.field, rounds: L.rounds, stopped: () => NEWS.stop,
        before: (o) => { say("info", L.doing + (o.total ? " (" + L.done(o.total) + " so far)" : "") + ". Stop ends it after the current request."); draw(); },
        after: () => load({ kind }),
      });
    } catch (err) {
      res = { total: 0, missed: 0, headline: 0, left: null, failure: err.message || L.doing + " failed.", filled: false, failed: [], noProfile: [], stalled: true };
    }
    const bits = [L.done(res.total)];
    if (res.missed) bits.push(res.missed + " not answered by the model, they will be asked again");
    if (res.failed.length) bits.push("no usable answer for " + res.failed.join(", ") + " (left for the next press)");
    if (res.noProfile.length) bits.push("the profile of " + res.noProfile.join(", ") + " could not be read, so " + (res.noProfile.length === 1 ? "that company was" : "those companies were") + " skipped");
    if (res.headline) bits.push(res.headline + " from headlines only (the page could not be read)");
    if (res.left) bits.push(res.left + " still waiting");
    if (res.filled) bits.push("the article limit was filled, so the bar may be too low");
    if (kind === "weigh") NEWS.weighStalled = !!res.stalled || !!res.failure;     // whatever is left must not hold up Analyze for ever
    const note = res.failure ? say("bad", bits.join(", ") + ". Stopped: " + res.failure) : say("ok", bits.join(", ") + (NEWS.stop ? ". Stopped by you." : "."));
    NEWS.busy = ""; NEWS.stop = false;
    await load({ kind });
    return note;
  }

  async function openReport(key) {
    const R = NEWS.reports;
    R.key = key; R.doc = null;
    draw();
    let doc = null;
    try { doc = await api("/api/news/report?key=" + encodeURIComponent(key)); }
    catch (err) { NEWS.note = { kind: "bad", text: err.message || "The report could not be opened.", at: "report" }; }
    if (R.key !== key) return;                                                      // another one was picked meanwhile
    R.doc = doc;
    if (!doc) R.key = "";
    draw();
  }

  async function writeReport() {
    if (NEWS.busy) return;
    const R = NEWS.reports;
    NEWS.busy = "report";
    say("info", "Claude is writing the report from the company analyses. It is a long one: this can take a few minutes.");
    R.doc = null; R.key = "";
    draw();
    let note;
    try {
      const doc = await api("/api/news/report", { scope: R.scope });
      R.doc = doc; R.key = doc.key;
      note = say("ok", "Report written: " + doc.scope_label + ", " + newsPlural(doc.count, "company", "companies") + "." + newsShortNote(doc.short));
    } catch (err) {
      note = say("bad", err.message || "The report could not be written.");
    }
    NEWS.busy = "";
    await load({ kind: "report" });
    return note;
  }

  async function runAll() {
    if (NEWS.busy) return;
    const chain = NEWS.chain = { stopped: false };
    NEWS.confirm = false;
    if (NEWS.ticker) { NEWS.ticker = ""; NEWS.open.clear(); await load({ kind: "filter" }); }      // it works on every company, so the page shows every company
    let note;
    try {
      note = await newsRunAll([refresh, () => sort(""), () => runLoop("weigh", ""), () => runLoop("analyze", ""), writeReport], () => chain.stopped);
    } catch (err) {
      note = { kind: "bad", text: err.message || "The run failed." };
    }
    NEWS.chain = null; NEWS.busy = ""; NEWS.stop = false; NEWS.note = note;
    await load();
  }

  async function read(id) {
    NEWS.art[id] = { state: "loading" };
    draw();
    let doc;
    try { doc = await api("/api/news/article?id=" + encodeURIComponent(id)); }
    catch (err) { doc = { ok: false, message: err.message || "The page could not be fetched." }; }
    NEWS.art[id] = { state: "done", doc };
    draw();
  }

  /* Open the Events screen: on a company ({ticker}), on one headline ({id}, with or without the company's filter),
     or on one of the lists ({view: "important" | "skipped" | "pending" | "events" | "verdicts" | "report"}). */
  function openEvents(opts) {
    const o = opts || {}, there = !panel.hidden;
    if (NEWS.ticker !== (o.ticker || "")) { NEWS.ticker = o.ticker || ""; NEWS.open.clear(); }
    if (o.ticker) NEWS.by = "co";
    NEWS.want = o.id ? { id: o.id } : o.view && !o.ticker ? { view: o.view } : null;
    showTab("events");
    if (there) load();                       // showing the tab loads it, unless it was already open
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

  document.addEventListener("click", (e) => {      // on the document: the Overview may draw its tile again
    if (!e.target.closest("#ov-news")) return;
    const item = e.target.closest("[data-open]");
    if (item) return openEvents({ id: item.dataset.open });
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

  document.addEventListener("click", (e) => {      // on the document: the company page may show it in a window
    const box = e.target.closest("#co-news");
    if (!box) return;
    const mode = e.target.closest("[data-co]");
    if (mode) { coMode.value = mode.dataset.co; return drawCompanyNews(box, COMPANY); }
    const item = e.target.closest("[data-open]");
    if (item) return openEvents({ ticker: COMPANY, id: item.dataset.open });
    if (e.target.closest("[data-all]")) openEvents({ ticker: COMPANY });
  });

  /* ---- keeping the cards in step with the portfolio ---- */
  function sync() {
    if (typeof SERVER === "undefined" || !SERVER) return;
    const stamp = [SERVER.active, (SERVER.holdings || []).map((h) => h.ticker).join(","),
      ((SERVER.research && SERVER.research.companies) || []).map((c) => c.ticker + (c.hidden ? "-" : "")).join(",")].join("|");
    if (stamp === scopeStamp) {
      if ($("ov-news") && !$("ov-news").firstChild) drawOverview();      // the Overview was laid out again
      return;
    }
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
