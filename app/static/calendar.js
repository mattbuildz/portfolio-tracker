"use strict";

/* Calendar tab: the next earnings date of every researched company, held or
   watched. One tile answers one question: what is next, what the chosen day,
   week or month holds, which weeks are busy, what you hold, what is not
   confirmed, what has passed, who has no date. It opens on the current week.
   The date is the profile's `earnings` block (profil.json, written by the
   analysis skill), sent with SERVER.research; the app never types or edits it.
   A date already gone stays on the calendar, dimmed: it means the profile
   wants refreshing after the report.

   Loaded after app.js (TABS, showTab, $, SERVER, POSITIONS), motion.js (M) and
   company.js (openCompany, esc). Hidden like the watchlist when no research
   folder is configured. */

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86400000;
const utcDay = (iso) => { const m = ISO_DAY.exec(iso); return m ? Date.UTC(+m[1], m[2] - 1, +m[3]) : null; };
const isoOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const weekStart = (ms) => ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY_MS;   // weeks run Monday to Sunday

/* Researched companies as calendar rows, sorted by date, plus those with no
   usable date. Set-aside companies (hidden on the watchlist) are left out. */
function calendarRows(companies, today) {
  const rows = [], undated = [];
  for (const c of companies) {
    if (c.hidden) continue;
    const at = utcDay(c.earnings && c.earnings.next);
    if (at === null || isoOf(at) !== c.earnings.next) { undated.push(c); continue; }   // 31 February is no date
    rows.push(Object.assign({}, c, { days: Math.round((at - utcDay(today)) / DAY_MS) }));
  }
  rows.sort((a, b) => a.days - b.days || a.ticker.localeCompare(b.ticker));
  return { rows, undated };
}

/* The days a view shows around `dayIso` ("day", "week" or "month") and its
   title. A month view is whole weeks, so it also shows the edges of the
   neighbouring months. All in UTC, so a clock change never moves a day. */
function calendarRange(view, dayIso) {
  const at = utcDay(dayIso), d = new Date(at);
  const fmt = (ms, o) => new Date(ms).toLocaleDateString("en-GB", Object.assign({ timeZone: "UTC" }, o));
  let from = at, n = 1, title = fmt(at, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  if (view === "week") {
    from = weekStart(at); n = 7;
    title = fmt(from, { day: "numeric", month: "short" }) + " – " + fmt(from + 6 * DAY_MS, { day: "numeric", month: "short", year: "numeric" });
  } else if (view === "month") {
    from = weekStart(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
    n = (weekStart(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)) + 7 * DAY_MS - from) / DAY_MS;
    title = fmt(at, { month: "long", year: "numeric" });
  }
  return { days: Array.from({ length: n }, (_, i) => isoOf(from + i * DAY_MS)), title };
}

/* The day to anchor on after Previous (-1) or Next (+1). A month step lands on
   the 1st, or on today when it reaches the current month. */
function calendarShift(view, dayIso, dir, today) {
  const d = new Date(utcDay(dayIso));
  if (view === "month") {
    const first = isoOf(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + dir, 1));
    return first.slice(0, 7) === today.slice(0, 7) ? today : first;
  }
  return isoOf(+d + dir * (view === "week" ? 7 : 1) * DAY_MS);
}

/* The weeks from the first report (or this week) to the last, as columns. In a
   long season a run of three or more empty weeks becomes one { skip } column, so
   one date far away does not squeeze the rest. This week always keeps its own. */
function calendarWeeks(rows, today, most = 14) {
  const byWeek = {}, now = weekStart(utcDay(today));
  for (const c of rows) { const w = weekStart(utcDay(c.earnings.next)); (byWeek[w] = byWeek[w] || []).push(c); }
  const all = Object.keys(byWeek).map(Number).concat(now), last = Math.max(...all), cols = [];
  for (let w = Math.min(...all); w <= last; w += 7 * DAY_MS) cols.push({ week: isoOf(w), now: w === now, list: byWeek[w] || [] });
  if (cols.length <= most) return cols;
  const out = [];
  for (let i = 0; i < cols.length;) {
    let j = i;
    while (j < cols.length && !cols[j].list.length && !cols[j].now) j++;
    if (j - i >= 3) { out.push({ skip: j - i }); i = j; } else out.push(cols[i++]);
  }
  return out;
}

function localToday() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

let CAL_VIEW = "week", CAL_DAY = null;   // CAL_DAY null: today, so a tab left open rolls over at midnight
let CAL_OPEN = null;                     // the tile opened into its full list
let CAL_DRAWN = "", CAL_SEEN = false;    // what is on the screen; whether the entrance has played
let CAL = null;                          // the companies as last drawn (calendarModel)
const CM = typeof M === "undefined" ? null : M.scope();

/* ---------- words ---------- */
const CAL_WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];
const calWord = (n) => CAL_WORDS[n] || String(n);
const calPlus = (d, n) => isoOf(utcDay(d) + n * DAY_MS);
const calWeek = (d) => isoOf(weekStart(utcDay(d)));
/* The year is written only for a date so far away that the month alone would mislead. */
const calFmt = (d, o) => new Date(utcDay(d)).toLocaleDateString("en-GB", Object.assign({ timeZone: "UTC" }, o,
  o.month && Math.abs(utcDay(d) - utcDay(localToday())) > 300 * DAY_MS ? { year: "numeric" } : {})).replace(",", "");
const calDm = (d) => calFmt(d, { day: "numeric", month: "short" });
const calShort = (d) => calFmt(d, { weekday: "short", day: "numeric", month: "short" });
const calLong = (d) => calFmt(d, { weekday: "long", day: "numeric", month: "long" });
const calSpan = (a, b) => (a.slice(0, 7) === b.slice(0, 7) ? String(+a.slice(8)) : calDm(a)) + " – " + calDm(b);
const calAnd = (list) => list.length > 1 ? list.slice(0, -1).join(", ") + " and " + list[list.length - 1] : list[0];

/* ---------- data ---------- */
function calendarModel(companies, today) {
  const { rows, undated } = calendarRows(companies, today);
  const colour = new Map(POSITIONS.map(p => [p.t, p.col]));
  for (const c of rows) {
    const e = c.earnings, days = c.days, n = Math.abs(days) + (Math.abs(days) === 1 ? " day" : " days");
    Object.assign(c, { date: e.next, conf: Boolean(e.confirmed), past: days < 0, col: c.held ? colour.get(c.ticker) : null,
      period: e.period || "", time: e.time || "", source: e.source || "", kind: c.held ? "held" : "watched",
      when: days === 0 ? "today" : days > 0 ? "in " + n : "passed " + n + " ago" });
  }
  const byDay = {}, weeks = {};
  for (const c of rows) {
    (byDay[c.date] = byDay[c.date] || []).push(c);
    (weeks[calWeek(c.date)] = weeks[calWeek(c.date)] || []).push(c);
  }
  const top = Math.max(0, ...Object.values(weeks).map(l => l.length));
  return { today, rows, undated, byDay, weeks, top, dense: top > 1 ? Object.keys(weeks).filter(w => weeks[w].length === top) : [],
    ahead: rows.filter(c => !c.past), next: rows.find(c => !c.past) };
}

/* ---------- one report, drawn four ways ---------- */
const calMark = (c) => '<i class="cal-mark' + (c.held ? " held" : "") + '"' + (c.col ? ' style="--c:' + c.col + '"' : "") + "></i>";
const calBadge = (c) => '<span class="badge ' + (c.conf ? "badge-income" : "badge-split") + '">' + (c.conf ? "Confirmed" : "Estimate") + "</span>";
const calCls = (c) => (c.conf ? " conf" : " est") + (c.past ? " past" : "");
const calDetail = (c) => esc([c.period, c.time].filter(Boolean).join(" · "));
/* What every report button says to a screen reader, and where it leads. */
const calAttrs = (c, id) => ' data-t="' + esc(c.ticker) + '"' + (id ? ' data-id="' + id + esc(c.ticker) + '"' : "") + ' aria-label="' +
  esc([c.ticker, c.name, c.kind, c.date, c.period, c.time, c.when + (c.past ? ", refresh the profile" : ""),
    c.conf ? "confirmed" : "estimate", c.source && "source: " + c.source].filter(Boolean).join(", ")) + '"';

function calEvent(c, id) {
  return '<button type="button" class="cal-ev' + calCls(c) + '"' + calAttrs(c, id) + '><span class="cal-ev-t">' + calMark(c) + '<b class="tkr">' + esc(c.ticker) +
    '</b></span><span class="cal-more"><span class="cal-nm">' + esc(c.name) + " · " + c.kind + "</span>" + (calDetail(c) ? "<span>" + calDetail(c) + "</span>" : "") +
    '<span class="cal-when">' + c.when + (c.past ? ", refresh the profile" : "") + "</span>" + calBadge(c) +
    (c.source && CAL_VIEW === "day" ? '<span class="cal-src">Source: ' + esc(c.source) + "</span>" : "") + "</span></button>";
}
function calRow(c, id) {
  return '<button type="button" class="cal-row' + calCls(c) + '"' + calAttrs(c, id) + '><span class="cal-row-d num">' + calShort(c.date) + '</span><span class="cal-row-n">' +
    calMark(c) + '<b class="tkr">' + esc(c.ticker) + "</b> <span>" + esc(c.name) + " · " + c.kind + '</span></span><span class="cal-row-p">' + calDetail(c) +
    (c.past ? (calDetail(c) ? "<br>" : "") + "refresh the profile" : "") + '</span><span class="cal-row-w">' + c.when + "</span>" + calBadge(c) + "</button>";
}
function calMini(c, id) {
  return '<button type="button" class="cal-mini' + calCls(c) + '"' + calAttrs(c, id) + ">" + calMark(c) + '<b class="tkr">' + esc(c.ticker) + '</b><span class="num">' + calDm(c.date) +
    "</span><span>" + (c.past ? c.when.replace("passed ", "") : c.when) + "</span></button>";
}
const calRows = (list, id) => '<div class="cal-rows">' + list.map(c => calRow(c, id)).join("") + "</div>";
/* A closed tile stays short; the rest is one click away. */
function calMinis(list, id, tile) {
  const show = list.length > 7 ? list.slice(0, 6) : list;
  return '<div class="cal-minis">' + show.map(c => calMini(c, id)).join("") + "</div>" +
    (show.length < list.length ? '<button type="button" class="linklike cal-rest" data-open="' + tile + '">and ' + (list.length - show.length) + " more</button>" : "");
}

/* ---------- the tiles ----------
   Each has a title, the list its "Open the list" button shows, and a body. */
const CAL_TILES = {
  next: { title: "Next report", body: calNext },
  cal: { title: "Earnings calendar", body: calCalendar },
  season: { title: "Busiest weeks", list: () => CAL.rows, body: calSeason },
  held: { title: "Reports you hold", list: () => CAL.rows.filter(c => c.held), body(open, list) {
    const first = list.find(c => !c.past), n = CAL.rows.length;
    return '<p class="cal-say">' + (!list.length ? "None of the dates here belongs to a company you hold." :
      calWord(list.length) + " of " + n + (n === 1 ? " date" : " dates") + (list.length === 1 ? " belongs" : " belong") + " to your holdings" +
      (first ? "; " + esc(first.ticker) + " is first, " + first.when : "") + ".") + "</p>" + (open ? calRows(list, "he") : calMinis(list, "he", "held"));
  } },
  est: { title: "Not confirmed yet", list: () => CAL.ahead.filter(c => !c.conf), body(open, list) {
    const n = CAL.ahead.length, ok = n - list.length;
    if (!n) return '<p class="cal-say">No date ahead.</p>';
    return '<p class="cal-say"><b class="num">' + list.length + "</b> of " + n + (n === 1 ? " date" : " dates") + " ahead " +
      (list.length === 1 ? "is an estimate" : "are estimates") + (list.length ? " and may move" : "") + '.</p><div class="cal-share" aria-hidden="true">' +
      (list.length ? '<i style="flex:' + list.length + '"></i>' : "") + (ok ? '<i class="ok" style="flex:' + ok + '"></i>' : "") + '</div><p class="cal-sub">' +
      list.length + (list.length === 1 ? " estimate, " : " estimates, ") + ok + " confirmed</p>" +
      (open ? calRows(list, "es") : '<div class="cal-chips">' + list.map(c => calEvent(c, "es")).join("") + "</div>");
  } },
  past: { title: "Passed", list: () => CAL.rows.filter(c => c.past), body: (open, list) => '<p class="cal-say">' + (list.length ? calWord(list.length) +
    (list.length === 1 ? " date has passed. Refresh the profile" : " dates have passed. Refresh the profiles") + " to get the next one." : "No date has passed.") + "</p>" +
    (open ? calRows(list, "pa") : calMinis(list, "pa", "past")) },
  none: { title: "No date", body: () => '<p class="cal-say">' + (CAL.undated.length ? "No earnings date in the profile: " + CAL.undated.map(c =>
    '<button type="button" class="linklike" data-t="' + esc(c.ticker) + '" title="' + esc(c.name) + '">' + esc(c.ticker) + "</button>").join(", ") + "." :
    "Every company on the calendar has a date.") + "</p>" },
};

function calNext() {
  const c = CAL.next;
  if (!c) return '<p class="cal-say">' + (CAL.rows.length ? "No report ahead: every date has passed. Refresh the profiles to get the next ones." :
    CAL.undated.length ? "No researched company has an earnings date yet. The date comes from the <code>earnings</code> block of each <code>profil.json</code>." :
    "No researched companies yet. Each <code>&lt;TICKER&gt;/index.html</code> in the research folder becomes one, and its date comes from the <code>earnings</code> block of <code>profil.json</code>.") + "</p>";
  const n = c.days + 1, same = CAL.byDay[c.date].slice(1);
  return '<div class="cal-next"><button type="button" class="cal-big"' + calAttrs(c) + ">" + calMark(c) + '<b class="tkr">' + esc(c.ticker) + "</b><span>" + esc(c.name) + " · " + c.kind +
    '</span></button><p><b class="num">' + c.when + "</b> " + esc([calLong(c.date), c.time].filter(Boolean).join(", ")) + "<br>" + (c.period ? esc(c.period) + " " : "") + calBadge(c) + "</p></div>" +
    (same.length ? '<p class="cal-sub">' + (same.length === 1 ? "One more report" : calWord(same.length) + " more reports") + ' the same day</p><div class="cal-chips">' + same.map(x => calEvent(x)).join("") + "</div>" : "") +
    (n > 15 ? "" : '<div class="cal-count' + (n > 8 ? " long" : "") + '" style="--n:' + n + '" role="group" aria-label="Days to the report">' + Array.from({ length: n }, (_, i) => {
      const d = calPlus(CAL.today, i);
      return '<button type="button" data-day="' + d + '" class="' + (i ? "" : "today") + (i === n - 1 ? " end" : "") + '" aria-label="Show ' + calLong(d) + '"><span>' +
        calFmt(d, { weekday: n > 8 ? "narrow" : "short" }) + '</span><b class="num">' + +d.slice(8) + "</b></button>";
    }).join("") + "</div>");
}

function calSeason(open, list) {
  const twice = Object.keys(CAL.byDay).filter(d => CAL.byDay[d].length > 1);
  const say = '<p class="cal-say">' + (CAL.dense.length ? calWord(CAL.dense.length) + (CAL.dense.length === 1 ? " week has " : " weeks have ") + CAL.top + " reports: " +
      CAL.dense.map(w => '<button type="button" class="linklike" data-go="' + CAL.weeks[w][0].date + '" data-goview="week">' + calSpan(w, calPlus(w, 6)) + "</button>").join(", ") + "." :
      "No week has more than one report.") +
    (twice.length ? " " + calWord(twice.length) + (twice.length === 1 ? " day has" : " days have") + " two or more: " +
      twice.map(d => '<button type="button" class="linklike" data-day="' + d + '">' + calShort(d) + "</button>").join(", ") + "." : "") + "</p>";
  if (open) return say + calRows(list, "se");
  const cols = calendarWeeks(CAL.rows, CAL.today);
  let month = "";
  const columns = cols.map(w => {
    if (w.skip) return '<div class="skip"><b aria-hidden="true">···</b><span>' + w.skip + " wks</span></div>";
    const label = w.week.slice(0, 7) === month ? "&nbsp;" : calFmt(w.week, { month: "short" }).replace(" ", "<br>");
    month = w.week.slice(0, 7);
    return '<div class="' + (CAL.dense.includes(w.week) ? "dense" : "") + (w.now ? " now" : "") + '"><span class="cal-stack">' +
      w.list.map(c => '<button type="button" class="cal-bl' + calCls(c) + '"' + calAttrs(c, "se") + ">" + calMark(c) + '<b class="tkr">' + esc(c.ticker) + "</b></button>").join("") +
      '</span><b class="num">' + +w.week.slice(8) + "</b><span>" + label + "</span></div>";
  }).join("");
  return say + '<div class="cal-hist" style="--n:' + cols.length + ";--lines:" + (columns.includes("<br>") ? 2 : 1) + '">' + columns +
    '</div><p class="cal-sub">Columns are weeks, named by their Monday.</p>';
}

/* The days the view is about: a month grid also shows its neighbours' days. */
function calShown(range, day) {
  return CAL_VIEW === "month" ? range.days.filter(d => d.slice(0, 7) === day.slice(0, 7)) : range.days;
}

/* The range in one sentence; it always says where the next report is. */
function calSentence(range, day) {
  const shown = calShown(range, day), from = shown[0], to = shown[shown.length - 1], now = shown.includes(CAL.today);
  const list = CAL.rows.filter(c => c.date >= from && c.date <= to), sure = list.filter(c => c.conf).length;
  const at = CAL_VIEW === "day" ? (now ? "today" : "on " + calLong(from)) : CAL_VIEW === "week" ? (now ? "this week, " : "in the week ") + calSpan(from, to) : now ? "this month" : "in " + range.title;
  const name = (c) => '<button type="button" class="linklike" data-t="' + esc(c.ticker) + '">' + esc(c.name.length > 34 ? c.ticker : c.name) + "</button>";   // a button does not break across lines
  let s = "No report falls " + at + ".";
  if (list.length) {
    // Companies reporting on one day share its date; past six names the rest is a number.
    const named = list.length > 6 ? list.slice(0, 5) : list, days = [...new Set(named.map(c => c.date))], rest = list.length - named.length;
    const parts = days.map(d => {
      const same = named.filter(c => c.date === d);
      return calAnd(same.map(name)) + (CAL_VIEW === "day" ? "" : " on " + calShort(d)) + (same[0].past ? " (passed)" : "");
    }).concat(rest ? rest + " more" : []);
    s = calWord(list.length) + (list.length === 1 ? " report falls " : " reports fall ") + at + ": " + calAnd(parts) + ". " +
      (list.length === 1 ? (sure ? "The date is confirmed." : "The date is an estimate.") : sure === list.length ? "All of these dates are confirmed." :
        sure ? calWord(sure) + " of the " + list.length + (sure === 1 ? " dates is" : " dates are") + " confirmed." : "All of these dates are estimates.");
  }
  if (CAL.next && !list.includes(CAL.next)) s += " The next report is " + name(CAL.next) + ' on <button type="button" class="linklike" data-go="' + CAL.next.date + '">' +
    calLong(CAL.next.date) + "</button>, " + CAL.next.when + ".";
  return s;
}

function calCalendar() {
  const day = CAL_DAY || CAL.today, range = calendarRange(CAL_VIEW, day), shown = calShown(range, day);
  const full = CAL_VIEW !== "month" && shown.some(d => (CAL.byDay[d] || []).length > 2);   // three reports in one narrow column: tickers only
  const btn = (a, label, text) => '<button type="button" class="btn" data-a="' + a + '" aria-label="' + label + '">' + text + "</button>";
  return '<div class="cal-bar">' + btn("prev", "Previous " + CAL_VIEW, "‹") + btn("today", "Today", "Today") + btn("next", "Next " + CAL_VIEW, "›") +
    '<span class="cal-title">' + range.title + '</span><div class="viz-seg" role="group" aria-label="Calendar view">' + ["day", "week", "month"].map(v =>
      '<button type="button" data-view="' + v + '" aria-pressed="' + (v === CAL_VIEW) + '">' + v[0].toUpperCase() + v.slice(1) + "</button>").join("") + "</div></div>" +
    '<p class="cal-say">' + calSentence(range, day) + "</p>" +
    (CAL_VIEW === "month" ? '<div class="cal-dow" aria-hidden="true">' + range.days.slice(0, 7).map(d => "<span>" + calFmt(d, { weekday: "short" }) + "</span>").join("") + "</div>" : "") +
    '<div class="cal-days ' + CAL_VIEW + (full && CAL_VIEW === "week" ? " packed" : "") + '">' + range.days.map(d => '<div class="cal-c' + (d === CAL.today ? " today" : "") + (shown.includes(d) ? "" : " other") +
      '"><button type="button" class="cal-date" data-day="' + d + '" data-id="d' + d + '" aria-label="Show ' + calLong(d) + '">' + (CAL_VIEW === "month" ? "" : calFmt(d, { weekday: "short" }) + " ") + +d.slice(8) +
      '</button><div class="cal-in">' + (CAL.byDay[d] || []).map(c => calEvent(c, "c")).join("") + "</div></div>").join("") + "</div>";
}

/* ---------- layout ---------- */
const calWidth = () => { const w = $("cal-tiles").clientWidth; return w < 640 ? "phone" : w < 1000 ? "narrow" : "wide"; };

/* Tile → columns of 12. Rows are always filled: the widest tiles of a row take what is left. */
function calPack(width) {
  const wide = width === "wide", span = { next: wide ? 5 : 12, cal: !wide || CAL_VIEW === "month" ? 12 : CAL_VIEW === "week" ? 7 : 5,
    season: wide ? 7 : 12, held: wide ? 5 : 6, est: wide ? 6 : 12, past: wide ? 3 : 6, none: wide ? 3 : 6 };
  const size = (k) => width === "phone" || CAL_OPEN === k ? 12 : span[k];
  let left = CAL.rows.length ? Object.keys(CAL_TILES) : ["next", "cal"].concat(CAL.undated.length ? "none" : []);
  if (wide && CAL_VIEW === "month") left = ["cal"].concat(left.filter(k => k !== "cal"));
  const out = [];
  while (left.length) {
    let room = 12;
    const line = [];
    for (const k of left) if (size(k) <= room) { line.push([k, size(k)]); room -= size(k); }
    left = left.filter(k => !line.some(x => x[0] === k));
    const max = Math.max(...line.map(x => x[1])), widest = line.filter(x => x[1] === max);
    widest.forEach((x, i) => { x[1] += Math.floor(room / widest.length) + (i === widest.length - 1 ? room % widest.length : 0); });
    out.push(...line);
  }
  return out;
}

/* Which control has the focus, in words that survive a redraw. */
const calKey = (b) => [(b.closest("[data-k]") || { dataset: {} }).dataset.k, b.dataset.open ? "" : b.classList[0]].concat(["t", "day", "a", "view", "go", "open"].map(x => b.dataset[x])).join("|");

function calPut() {
  const box = $("cal-tiles"), panel = $("panel-cal"), hist = box.querySelector(".cal-hist"), scrolled = hist ? hist.scrollLeft : 0;
  const focused = panel.contains(document.activeElement) ? calKey(document.activeElement) : null;
  CM.tip("");
  box.innerHTML = calPack(calWidth()).map(([k, n]) => {
    const t = CAL_TILES[k], list = t.list ? t.list() : [], open = CAL_OPEN === k;
    return '<section class="cal-t k-' + k + '" data-k="' + k + '" style="grid-column:span ' + n + '" aria-labelledby="cal-h-' + k + '"><i class="cal-bg" data-id="bg-' + k + '" data-box></i>' +
      '<div class="cal-tile-in" data-id="in-' + k + '" data-clip><div class="cal-h"><h2 id="cal-h-' + k + '">' + t.title + "</h2>" +
      (k === "cal" ? '<span class="hint">the next report of every researched company, held or watched. The date comes from its profile.</span>' : "") +
      (list.length || open ? '<button type="button" class="btn-tiny" data-open="' + k + '" aria-expanded="' + open + '" aria-label="' + (open ? "Close the list" : "Open the list") + ": " + t.title + '">' +
        (open ? "Close" : "Open the list") + "</button>" : "") + "</div>" + t.body(open, list) + "</div></section>";
  }).join("");
  const c = CAL.next;
  $("cal-next").innerHTML = c ? 'Next report: <button type="button" class="linklike" data-go="' + c.date + '">' + esc(c.ticker) + " · " + c.date + "</button>." :
    CAL.rows.length ? "No report ahead: refresh the profiles." : "No earnings dates yet.";
  const strip = box.querySelector(".cal-hist");
  if (strip) strip.scrollLeft = scrolled;
  if (focused) {
    const to = [...panel.querySelectorAll("button")].find(b => calKey(b) === focused);
    if (to) to.focus({ preventScroll: true });
  }
}

/* FLIP where [data-box] stretches and everything else only travels, so text is
   never squeezed; a child subtracts its parent's move. */
function calMorph() {
  const box = $("cal-tiles"), all = () => [...box.querySelectorAll("[data-id]")];
  const was = new Map(all().map(e => [e.dataset.id, e.getBoundingClientRect()]));
  calPut();
  const els = all(), now = new Map(els.map(e => [e, e.getBoundingClientRect()]));
  for (const e of els) {
    const a = was.get(e.dataset.id), b = now.get(e), p = e.parentElement.closest("[data-id]");
    const pa = p && was.get(p.dataset.id), pb = pa && now.get(p), clip = e.hasAttribute("data-clip");
    if (!a) { if (!p || pa) CM.play(e, [{ opacity: 0 }, { opacity: 1 }], { duration: 420, delay: 260 }); continue; }
    const dx = a.left - b.left - (pb ? pa.left - pb.left : 0), dy = a.top - b.top - (pb ? pa.top - pb.top : 0);
    const stretch = e.hasAttribute("data-box") && b.width && b.height, sx = stretch ? a.width / b.width : 1, sy = stretch ? a.height / b.height : 1;
    if (!clip && Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < .005 && Math.abs(sy - 1) < .005) continue;
    CM.play(e, [Object.assign({ transformOrigin: "0 0", transform: `translate(${dx}px,${dy}px) scale(${sx},${sy})` },
      clip && { clipPath: `inset(0 ${Math.max(0, b.width - a.width)}px ${Math.max(0, b.height - a.height)}px 0)` }),
      Object.assign({ transformOrigin: "0 0", transform: "none" }, clip && { clipPath: "inset(0 0 0 0)" })], { duration: 700, easing: CM.EASE.inout });
  }
}

/* Called by app.js after every state change and keystroke, by the clock, on a
   resize and when the tab opens. It draws only when something it shows changed,
   and quietly: `move` comes from the tab's own controls and transforms. */
function renderCalendar(move) {
  const research = (SERVER && SERVER.research) || { enabled: false, companies: [] };
  $("tab-cal").hidden = !research.enabled;
  if (!research.enabled || $("panel-cal").hidden) return;

  const today = localToday();
  if (CAL_DAY === today) CAL_DAY = null;
  CAL = calendarModel(research.companies, today);
  if (CAL_OPEN && !CAL_TILES[CAL_OPEN].list().length) CAL_OPEN = null;
  const drawn = JSON.stringify([today, CAL_VIEW, CAL_DAY, CAL_OPEN, calWidth(), CAL.rows.map(c => [c.ticker, c.name, c.held, c.col, c.earnings]), CAL.undated.map(c => [c.ticker, c.name])]);
  if (drawn === CAL_DRAWN) return;
  CAL_DRAWN = drawn;
  if (move) calMorph(); else calPut();
}

/* Previous, Next, a day, another view: one way to change what the calendar tile shows. */
function calGo(view, day) {
  const from = calendarRange(CAL_VIEW, CAL_DAY || localToday()).days[0], sameView = view === CAL_VIEW;
  const was = $("cal-tiles").querySelector(".cal-days").getBoundingClientRect();
  const outside = !(document.activeElement && document.activeElement.closest(".cal-days, .cal-bar"));
  CAL_VIEW = view; CAL_DAY = day;
  renderCalendar(true);
  const range = calendarRange(CAL_VIEW, CAL_DAY || CAL.today), dir = Math.sign(utcDay(range.days[0]) - utcDay(from)), days = $("cal-tiles").querySelector(".cal-days");
  $("cal-live").textContent = range.title;
  if (sameView && dir) {
    CM.play(days, [{ opacity: 0, transform: `translateX(${dir * 40}px)` }, { opacity: 1, transform: "none" }], { duration: 500 });
    CM.play($("cal-tiles").querySelector(".cal-title"), [{ opacity: 0, transform: `translateX(${dir * 26}px)` }, { opacity: 1, transform: "none" }], { duration: 450 });
  }
  if (outside && (was.bottom < 160 || was.top > innerHeight - 120))   // asked for from another tile, with the calendar out of sight
    days.closest(".cal-t").scrollIntoView({ block: "center", behavior: CM.calm() ? "auto" : "smooth" });
}

function calEnter() {
  const box = $("cal-tiles");
  CM.enter(box.children, { gap: 70, y: 18 });
  CM.enter(box.querySelectorAll(".cal-count > button"), { gap: 70, delay: 350, duration: 450, easing: CM.EASE.back,
    frames: [{ opacity: 0, transform: "scale(.6)" }, { opacity: 1, transform: "none" }] });
  CM.enter(box.querySelectorAll(".cal-bl"), { gap: 45, delay: 350, y: -16, duration: 600 });
}

function calTip(e) {
  const b = e.target.closest("[data-t]"), c = b && !b.matches(".cal-row, .linklike") && CAL.rows.find(x => x.ticker === b.dataset.t);
  if (!c) return CM.tip("");
  const r = b.getBoundingClientRect();
  CM.tip('<span class="cal-tip"><b>' + esc(c.ticker) + "</b> " + esc(c.name) + " · " + c.kind + '<br><span class="num">' + calShort(c.date) + "</span>" + (c.time ? ", " + esc(c.time) : "") +
    "<br>" + (c.period ? esc(c.period) + " · " : "") + (c.conf ? "confirmed" : "estimate") + "<br>" + c.when + (c.past ? ", refresh the profile" : "") +
    (c.source ? "<br>Source: " + esc(c.source) : "") + "</span>", r.right - 8, r.top + 4);
}

if (typeof document !== "undefined" && document.getElementById("panel-cal")) {
  TABS.push("cal");
  $("tab-cal").addEventListener("click", () => showTab("cal"));
  const panel = $("panel-cal"), toggle = (k) => { CAL_OPEN = CAL_OPEN === k ? null : k; renderCalendar(true); };
  panel.addEventListener("click", (e) => {
    const b = e.target.closest("button"), x = b && b.dataset, day = CAL_DAY || localToday();
    if (!b) return;
    if (x.t) { CM.tip(""); openCompany(x.t, "cal"); }
    else if (x.a === "today") calGo(CAL_VIEW, null);
    else if (x.a) calGo(CAL_VIEW, calendarShift(CAL_VIEW, day, x.a === "prev" ? -1 : 1, localToday()));
    else if (x.view) calGo(x.view, CAL_DAY);
    else if (x.day) calGo("day", x.day);                       // a day's number opens that day
    else if (x.go) calGo(x.goview || CAL_VIEW, x.go);          // keeps the view, moves to the report
    else if (x.open) toggle(x.open);
  });
  panel.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !CAL_OPEN) return;
    const k = CAL_OPEN;
    toggle(k);
    const b = panel.querySelector('.btn-tiny[data-open="' + k + '"]');
    if (b) b.focus({ preventScroll: true });
  });
  panel.addEventListener("pointerover", calTip);
  panel.addEventListener("pointerleave", () => CM.tip(""));
  panel.addEventListener("focusin", (e) => { if (e.target.matches(":focus-visible")) calTip(e); });
  panel.addEventListener("focusout", () => CM.tip(""));
  window.addEventListener("tabshown", (e) => {
    CM.tip("");
    if (e.detail !== "cal") return;
    renderCalendar();
    if (!CAL_SEEN && CAL_DRAWN) { CAL_SEEN = true; calEnter(); }
  });
  new ResizeObserver(() => renderCalendar()).observe($("cal-tiles"));
  // Nothing else redraws a tab left open overnight.
  setInterval(() => { if (CAL && CAL.today !== localToday()) renderCalendar(); }, 30000);
  document.addEventListener("visibilitychange", () => renderCalendar());
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { calendarRows, calendarRange, calendarShift, calendarWeeks };
}
