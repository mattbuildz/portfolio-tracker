"use strict";

/* Watchlist tab: companies you have researched but the active portfolio does
   not hold. Nothing here is typed: the server reads the research folder
   (app/vault.py) and sends every researched company with each /api/state, as
   SERVER.research, flagged `held` and `hidden`. The watchlist is the rows with
   neither. Writing an analysis adds a company; buying it moves it to Overview;
   Hide is the one thing stored, for a company looked at and set aside.

   One list that regroups. Two dates come from the profile, and they are not the
   same thing: `earnings` is the day the company reports (the Calendar tab shows
   it too), `next_review` is the day your analysis says to check the thesis
   again. The second is typed by hand and may be words.

   Loaded after app.js (TABS, showTab, SERVER, api, adopt, money, stampText,
   sortRows, SLICE), motion.js and company.js (openCompany, esc, statusBadge).
   The tab stays hidden when no research folder is configured, so the app
   without one looks as it always did. */

/* ---------- dates and groups: pure, checked by scripts/test_watchlist.js ---------- */
const WATCH_DAY_MS = 86400000;
const watchUtc = (iso) => Date.UTC(+iso.slice(0, 4), iso.slice(5, 7) - 1, +iso.slice(8, 10));

/* A date from a profile: {iso, days from today} for 2027-02-04 and 4.2.2027,
   {text} for anything else that was written, null for nothing. A day that does
   not exist (31.2.2027) stays the text it was, never a neighbouring day. */
function watchDate(value, today) {
  const text = value === null || value === undefined ? "" : String(value).trim();
  if (!text) return null;
  const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text), b = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})$/.exec(text);
  if (!a && !b) return { text };
  const iso = a ? text : b[3] + "-" + b[2].padStart(2, "0") + "-" + b[1].padStart(2, "0");
  const at = watchUtc(iso);
  if (new Date(at).toISOString().slice(0, 10) !== iso) return { text };
  return { iso, days: Math.round((at - watchUtc(today)) / WATCH_DAY_MS) };
}

const watchSameDay = (a, b) => Boolean(a && b && a.iso && a.iso === b.iso);
const watchDays = (n) => n + (n === 1 ? " day" : " days");
const watchWhen = (days) => (days === 0 ? "today" : days > 0 ? "in " + watchDays(days) : watchDays(-days) + " ago");

/* "This week" is the next 7 days, not the days left until Sunday: on a Sunday
   or on the 31st the calendar's own week and month would always be empty. */
const watchWhenGroup = (d) => (!d ? "none" : d.text ? "words" : d.days < 0 ? "over" : d.days <= 7 ? "week" : d.days <= 30 ? "month" : "later");
const WATCH_AHEAD = [["week", "This week", "within 7 days"], ["month", "This month", "in 8 to 30 days"], ["later", "Later", "in more than 30 days"],
  ["words", "Date in words", "as written in the analysis"]];
const THESIS_ORDER = { confirmed: 0, weakened: 1, decide: 2, broken: 3 };

/* The ways to group. `of` puts a row in one of `list`; `sort` is the column the
   groups are about, and `tail` the groups that have nothing in it. */
const WATCH_GROUPS = {
  review: { label: "Thesis review", sort: "review", of: r => watchWhenGroup(r.review), tail: ["words", "none"],
    list: [["over", "Overdue", "the review date has passed"], ...WATCH_AHEAD, ["none", "No date", "no review date in the profile"]] },
  results: { label: "Results", sort: "results", of: r => watchWhenGroup(r.results), tail: ["words", "none"],
    list: [["over", "Date passed", "the profile has no newer results date"], ...WATCH_AHEAD, ["none", "No date", "no results date in the profile"]] },
  thesis: { label: "Thesis status", sort: "thesis", of: r => (!r.status ? "none" : r.status in THESIS_ORDER ? r.status : "other"), tail: ["other", "none"],
    list: [["confirmed", "Thesis confirmed"], ["weakened", "Thesis weakened"], ["decide", "Decision needed"], ["broken", "Thesis broken"], ["other", "Other status"], ["none", "No thesis status"]] },
  age: { label: "Age of the analysis", sort: "analysed", tail: ["none"],
    of: r => (!r.last || r.last.text ? "none" : r.last.days >= -14 ? "new" : r.last.days >= -30 ? "month" : "old"),
    list: [["new", "Analysed in the last 14 days"], ["month", "Analysed 15 to 30 days ago"], ["old", "Analysed over 30 days ago"], ["none", "No dated analysis"]] },
  all: { label: "No groups" },
};

/* `rows` in their order, split into the groups that have any: [{key, label, note, rows}].
   `reversed` turns the groups round with the sort, except the ones with nothing to sort by. */
function watchGroups(rows, by, reversed) {
  const g = WATCH_GROUPS[by];
  if (!g.list) return rows.length ? [{ key: "all", label: "", note: "", rows }] : [];
  const main = g.list.filter(x => !g.tail.includes(x[0])), tail = g.list.filter(x => g.tail.includes(x[0]));
  return (reversed ? main.reverse() : main).concat(tail)
    .map(([key, label, note]) => ({ key, label, note: note || "", rows: rows.filter(r => g.of(r) === key) }))
    .filter(x => x.rows.length);
}

/* What the list says when no company is on it: held and set aside are different reasons. */
function watchEmptyText(total, aside) {
  return !total ? "No researched companies yet. Each <TICKER>/index.html in the research folder becomes one row."
    : aside ? "Every researched company you do not hold is set aside." : "You hold every company you have researched.";
}

/* ---------- shared with the other screens ---------- */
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

/* ---------- the list ---------- */
/* What each sorted column reads (sortRows in app.js). `first` is the order one
   click gives: cheapest, best thesis, soonest date, latest analysis. A company
   with nothing in the column goes to the bottom either way. */
const WATCH_COLUMNS = {
  name:     { label: "Company", get: r => r.name, text: true, first: "asc" },
  price:    { label: "Last price", get: r => r.price, first: "asc" },
  thesis:   { label: "Thesis", get: r => THESIS_ORDER[r.status], first: "asc" },
  results:  { label: "Results", get: r => r.results && r.results.days, first: "asc" },
  review:   { label: "Thesis review", get: r => r.review && r.review.days, first: "asc" },
  analysed: { label: "Last analysed", get: r => r.last && r.last.days, first: "desc" },
};

let WATCH_SHOW_HIDDEN = false;
let WATCH_BY = "review";
let WATCH_OPEN = null;             // the ticker whose details are unfolded
let WATCH_ERROR = "";
let WATCH_SEEN = false;            // the entrance has played
const WATCH_NODES = new Map();     // ticker or group → its element, kept so a re-render never rebuilds what you are in

function renderWatchlist() {
  const research = researchList();
  $("tab-watch").hidden = !research.enabled;
  if (!research.enabled) return;

  // The colour goes with the company's place in the research folder, so hiding,
  // buying or sorting never changes it.
  const today = localToday();
  const all = research.companies.map((c, i) => {
    const e = c.earnings && typeof c.earnings === "object" ? c.earnings : {};
    return { ...c, e, col: SLICE[i % SLICE.length], results: watchDate(e.next, today), review: watchDate(c.next_review, today), last: watchDate(c.analysed, today) };
  });
  const notHeld = all.filter(c => !c.held), held = all.length - notHeld.length;
  const watched = notHeld.filter(c => !c.hidden), hidden = notHeld.filter(c => c.hidden);
  $("tab-watch-count").textContent = watched.length;

  // Under a sort you asked for, the group's own column decides between equals.
  const own = WATCH_GROUPS[WATCH_BY].sort, base = own === "thesis" ? "review" : own;
  const order = (rows) => {
    const get = base && WATCH_COLUMNS[base].get, dir = base === "analysed" ? -1 : 1;
    const start = !base ? rows : rows.slice().sort((a, b) => { const x = get(a) ?? null, y = get(b) ?? null; return x === null || y === null ? (x === null) - (y === null) : (x - y) * dir; });
    return sortRows("watch", start, WATCH_COLUMNS);
  };
  const spec = SORT.watch, reversed = Boolean(spec && spec.key === own && spec.dir !== WATCH_COLUMNS[own].first);
  const groups = watchGroups(order(watched), WATCH_BY, reversed);
  if (WATCH_SHOW_HIDDEN && hidden.length) groups.push({ key: "aside", label: "Set aside", note: "off the list, and not priced while they are", rows: order(hidden) });

  // The newest price day on the list is the yardstick, as on Overview: a source
  // that stopped updating shows as a row behind the others.
  const priceDay = (c) => (c.price !== null && c.price !== undefined && c.as_of ? String(c.as_of).slice(0, 10) : "");
  const freshest = watched.reduce((d, c) => (priceDay(c) > d ? priceDay(c) : d), "");
  const out = watched.length ? [] : [watchNode("empty", '<p class="hint wl-none"></p>')];
  if (!watched.length) out[0].textContent = watchEmptyText(all.length, hidden.length);
  for (const g of groups) {
    if (g.label) {
      const head = watchNode("g-" + WATCH_BY + "-" + g.key, '<div class="wl-grp"><h3></h3><span></span></div>');
      watchPut(head.firstChild, esc(g.label));
      watchPut(head.lastChild, (g.note ? esc(g.note) + " · " : "") + g.rows.length + (g.rows.length === 1 ? " company" : " companies"));
      out.push(head);
    }
    for (const c of g.rows) out.push(watchRow(c, Boolean(priceDay(c)) && priceDay(c) < freshest));
  }
  watchPlace($("watch-rows"), out);

  $("watch-cols").hidden = !groups.length;
  for (const b of $("watch-cols").querySelectorAll("[data-sort-key]")) {
    const on = Boolean(spec && spec.key === b.dataset.sortKey);
    b.setAttribute("aria-pressed", String(on));
    b.querySelector("i").textContent = on ? (spec.dir === "asc" ? "▲" : "▼") : "";
    b.querySelector(".sr-only").textContent = on ? (spec.dir === "asc" ? ", ascending" : ", descending") : "";
  }
  for (const b of $("watch-by").children) b.setAttribute("aria-pressed", String(b.dataset.by === WATCH_BY));

  $("watch-error").textContent = WATCH_ERROR;
  $("watch-held").textContent = held ? held + " researched " + (held === 1 ? "company you hold is" : "companies you hold are") + " on Overview." : "";
  const toggle = $("watch-toggle-hidden");
  toggle.hidden = !hidden.length;
  toggle.textContent = (WATCH_SHOW_HIDDEN ? "Hide the " : "Show ") + hidden.length + " set aside";
  toggle.setAttribute("aria-expanded", String(WATCH_SHOW_HIDDEN));
  $("watch-foot").hidden = !WATCH_ERROR && !held && !hidden.length;
  watchEntrance();
}

function watchNode(id, html) {
  if (!WATCH_NODES.has(id)) {
    const el = M.el(html);
    el.dataset.id = id;
    WATCH_NODES.set(id, el);
  }
  return WATCH_NODES.get(id);
}

/* Writes a cell only when what it says has changed. */
function watchPut(el, html) {
  if (el.wlHtml === html) return;
  el.wlHtml = html;
  el.innerHTML = html;
}

/* Puts the elements in this order, and leaves the page alone when they are in it
   already: moving an element takes the focus off whatever is inside. */
function watchPlace(box, list) {
  if (box.children.length === list.length && list.every((el, i) => box.children[i] === el)) return;
  const at = document.activeElement;
  box.replaceChildren(...list);
  if (at && at !== document.activeElement && box.contains(at)) at.focus({ preventScroll: true });
}

const watchDayText = (iso) => M.day(iso, { year: "numeric" });

function watchPrice(c, lagging) {
  if (c.price === null || c.price === undefined)
    return '<span class="pending">' + (SERVER.snapshot && SERVER.snapshot.status === "fetching" && !c.hidden ? "fetching…" : "no price") + "</span>";
  const from = [c.source, stampText(c)].filter(Boolean).map(esc).join(" · ");
  return '<b class="num">' + money(c.price) + "</b>" + '<span class="sub num">' + from + "</span>" + (lagging ? '<span class="chip-stale" title="Other prices on the list are newer">stale</span>' : "");
}

function watchThesis(c) {
  return c.status ? statusBadge(c.status, c.status_label) : c.has_profile ? '<span class="pending">no status</span>' :
    '<span class="pending" title="The short profile (profil.json) is written by the analysis skill">full analysis only</span>';
}

/* One date in a cell. `days` in plain words; a date in words is shown as written. */
function watchDateCell(d, none, after) {
  if (!d) return '<b>—</b><span class="sub">' + none + "</span>";
  if (d.text) return '<b class="wl-words" title="' + esc(d.text) + '">' + esc(d.text) + '</b><span class="sub">as written</span>';
  return '<b class="num">' + watchDayText(d.iso) + "</b>" + after;
}
const watchTag = (c) => (c.results && c.results.iso ? ' <span class="wl-tag' + (c.e.confirmed ? " sure" : "") + '">' + (c.e.confirmed ? "confirmed" : "estimate") + "</span>" : "");
const watchPeriod = (c) => [c.e.period, c.e.time].filter(Boolean).map(esc).join(" · ");
const watchPeriodLine = (c) => (watchPeriod(c) ? '<span class="sub">' + watchPeriod(c) + "</span>" : "");
const watchOverdue = (days) => (days < 0 ? '<span class="sub wl-late">' + watchDays(-days) + " overdue</span>" : '<span class="sub">' + watchWhen(days) + "</span>");

function watchDates(c) {
  if (watchSameDay(c.results, c.review)) {
    const days = c.review.days;
    return '<div class="wl-c-both">' + watchDateCell(c.results, "", watchTag(c) +
      '<span class="sub"><strong>Results and review</strong> ' + watchWhen(days) + (days < 0 ? ', <span class="wl-late">review overdue</span>' : "") + "</span>" + watchPeriodLine(c)) + "</div>";
  }
  return '<div class="wl-c-re"><span class="wl-ml">Results</span>' +
      watchDateCell(c.results, "no results date", c.results && c.results.iso ? '<span class="sub">' + watchWhen(c.results.days) + watchTag(c) + "</span>" + watchPeriodLine(c) : "") + "</div>" +
    '<div class="wl-c-rv"><span class="wl-ml">Thesis review</span>' +
      watchDateCell(c.review, "no review date", c.review && c.review.iso ? watchOverdue(c.review.days) : "") + "</div>";
}

const watchEvents = (c) => c.events + (c.events === 1 ? " event" : " events");

/* The unfolded part: what each date is, where it comes from and how the two relate. */
function watchDetails(c) {
  const say = (d) => (d.text ? "“" + esc(d.text) + "”" : watchDayText(d.iso) + ", " + watchWhen(d.days));
  const gap = c.results && c.review && c.results.iso && c.review.iso ? c.review.days - c.results.days : null;
  const term = (name, help, value, more) => "<div><dt>" + name + "</dt><dd><b>" + value + "</b>" + (more ? "<span>" + more + "</span>" : "") + '<span class="hint">' + help + "</span></dd></div>";
  const results = [watchPeriod(c), c.results && c.results.iso ? (c.e.confirmed ? "confirmed" : "an estimate") : "", c.e.source ? "source: " + esc(c.e.source) : ""].filter(Boolean).join(" · ");
  return '<dl class="wl-dl">' +
    term("Results", "The day the company reports. From <code>earnings</code> in its profile; the Calendar tab shows it too.",
      c.results ? say(c.results) : "No date", c.results && c.results.days < 0 ? results + (results ? " · " : "") + "the profile has no newer date" : results) +
    term("Thesis review", "The day your analysis says to check the thesis again. From <code>next_review</code> in its profile.",
      c.review ? say(c.review) : "No date",
      gap === null ? "" : gap === 0 ? "the same day as the results" : watchDays(Math.abs(gap)) + (gap > 0 ? " after" : " before") + " the results") +
    term("Last analysed", "The newest dated event in its research folder.", c.last ? say(c.last) : "No dated event", watchEvents(c)) +
    "</dl>" + (c.has_profile ? "" : '<p class="hint">There is only the full analysis so far. The status and both dates come from the short profile, <code>profil.json</code>, which the analysis skill writes.</p>');
}

function watchRow(c, lagging) {
  const n = watchNode("c-" + c.ticker, '<div class="wl-row" role="group"><div class="wl-c-co"></div><div class="wl-c-pr"></div><div class="wl-c-th"></div>' +
    '<div class="wl-dates"></div><div class="wl-c-an"></div><div class="wl-act"></div>' +
    '<button type="button" class="wl-more" data-act="more" aria-expanded="false"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg></button>' +
    '<div class="wl-det" hidden><div class="wl-det-in"></div></div></div>');
  const cell = (cls) => n.querySelector(cls);
  n.dataset.t = c.ticker;
  n.setAttribute("aria-label", c.name);
  n.classList.toggle("off", c.hidden);
  watchPut(cell(".wl-c-co"), '<button type="button" class="wl-open" data-act="open" title="Company view"><span class="co-avatar" style="background:' + c.col + '" aria-hidden="true">' +
    esc(c.ticker.slice(0, 2)) + '</span><span class="wl-nm"><b>' + esc(c.name) + '</b><i class="tkr">' + esc(c.ticker) + "</i></span></button>");
  watchPut(cell(".wl-c-pr"), '<span class="wl-ml">Last price</span>' + watchPrice(c, lagging));
  watchPut(cell(".wl-c-th"), '<span class="wl-ml">Thesis</span>' + watchThesis(c));
  watchPut(cell(".wl-dates"), watchDates(c));
  watchPut(cell(".wl-c-an"), '<span class="wl-ml">Last analysed</span>' + (c.last ? '<b class="num">' + (c.last.iso ? watchDayText(c.last.iso) : esc(c.last.text)) + '</b><span class="sub">' + watchEvents(c) + "</span>" : "<b>—</b>"));
  watchPut(cell(".wl-act"), analysisLink(c.ticker) + '<button type="button" class="btn" data-act="' + (c.hidden ? "unhide" : "hide") + '" aria-label="' +
    esc((c.hidden ? "Put back " : "Hide ") + c.name) + '">' + (c.hidden ? "Put back" : "Hide") + "</button>");
  cell(".wl-more").setAttribute("aria-label", "Details of " + c.name);
  watchPut(cell(".wl-det-in"), watchDetails(c));
  return n;
}

/* The entrance, once: when the tab is first seen with something on it. */
function watchEntrance() {
  if (WATCH_SEEN || $("panel-watch").hidden || !$("watch-rows").children.length) return;
  WATCH_SEEN = true;
  M.enter($("watch-rows").children, { gap: 45 });
}

/* ---------- what the controls do ---------- */
const watchRowOf = (ticker) => $("watch-rows").querySelector('[data-id="c-' + CSS.escape(ticker) + '"]');
const watchFlip = (change) => M.flip($("watch-rows"), change, { gap: 12 });

function watchUnfold(ticker) {
  const run = (t, on) => {
    const n = WATCH_NODES.get("c-" + t), box = n.querySelector(".wl-det");
    n.querySelector(".wl-more").setAttribute("aria-expanded", String(on));
    n.classList.toggle("on", on);
    if (on) {
      box.hidden = false;
      M.play(box, [{ height: 0, opacity: 0 }, { height: box.offsetHeight + "px", opacity: 1 }], { duration: 480 });
    } else {
      M.play(box, [{ height: box.offsetHeight + "px", opacity: 1 }, { height: 0, opacity: 0 }], { duration: 320, easing: M.EASE.inout, fill: "none" })
        .then(() => { if (WATCH_OPEN !== t) box.hidden = true; });
    }
  };
  const was = WATCH_OPEN;
  WATCH_OPEN = was === ticker ? null : ticker;
  if (was) run(was, false);
  if (WATCH_OPEN) run(WATCH_OPEN, true);
}

/* Set a company aside or put it back. The row flies to the line that counts the
   set-aside ones, or out of it, so it is clear where it went. */
async function watchSetAside(ticker, hidden, quiet) {
  const c = researched(ticker), row = watchRowOf(ticker), btn = row && row.querySelector('[data-act="hide"], [data-act="unhide"]');
  const name = c ? c.name : ticker;
  if (btn) btn.disabled = true;
  let payload;
  try {
    payload = await api("/api/watch/hide", { ticker, hidden });
  } catch (err) {
    if (btn) btn.disabled = false;
    WATCH_ERROR = "Could not save: " + err.message;
    renderWatchlist();
    return watchBar("Could not " + (hidden ? "set " + name + " aside" : "put " + name + " back") + ": " + err.message, "Try again", () => watchSetAside(ticker, hidden));
  }
  WATCH_ERROR = "";
  const line = $("watch-toggle-hidden"), was = watchRowOf(ticker), a = was && was.getBoundingClientRect(), from = line.getBoundingClientRect();
  let ghost = null;
  if (was && !M.calm()) {
    ghost = was.cloneNode(true);
    ghost.removeAttribute("data-id");
    ghost.inert = true;
    ghost.setAttribute("aria-hidden", "true");
    ghost.classList.add("wl-ghost");
    Object.assign(ghost.style, { left: a.left + "px", top: a.top + "px", width: a.width + "px", height: a.height + "px" });
  }
  watchFlip(() => adopt(payload));
  const now = watchRowOf(ticker);
  if (now) now.querySelector("[data-act=hide], [data-act=unhide]").disabled = false;
  if (ghost && !now) {
    const b = line.getBoundingClientRect();
    $("panel-watch").append(ghost);
    M.play(ghost, [{ transformOrigin: "0 0", transform: "none", opacity: 1 },
      { transformOrigin: "0 0", transform: `translate(${b.left - a.left}px,${b.top - a.top}px) scale(${Math.min(1, b.width / a.width)},${Math.min(1, b.height / a.height)})`, opacity: .1 }],
      { duration: 650, easing: M.EASE.inout, fill: "both" }).then(() => ghost.remove());
  } else if (now && !was && from.width) {
    const b = now.getBoundingClientRect();
    M.play(now, [{ transformOrigin: "0 0", transform: `translate(${from.left - b.left}px,${from.top - b.top}px) scale(.2)`, opacity: .1 }, { transformOrigin: "0 0", transform: "none", opacity: 1 }],
      { duration: 650, easing: M.EASE.inout });
  }
  if (quiet) {
    const to = now && now.querySelector(".wl-open");
    if (to) to.focus({ preventScroll: true });
  } else watchBar(name + (hidden ? " is set aside." : " is back on the list."), "Undo", () => watchSetAside(ticker, !hidden, true));
}

/* A line at the foot of the window with one button. It takes the focus, since the
   button that was pressed may be gone, and stays while it is being used. */
function watchBar(text, label, run) {
  document.querySelectorAll(".mo-toast").forEach(e => e.remove());
  const bar = M.el('<div class="mo-toast wl-bar-say" role="status"><span>' + esc(text) + '</span><button type="button">' + label + "</button></div>"), b = bar.lastChild;
  const gone = () => {
    const had = bar.contains(document.activeElement), to = $("watch-toggle-hidden");
    bar.remove();
    if (had && !to.hidden && !$("panel-watch").hidden) to.focus({ preventScroll: true });
  };
  document.body.append(bar);
  M.play(bar, [{ transform: "translate(-50%,20px)", opacity: 0 }, { transform: "translate(-50%,0)", opacity: 1 }], { duration: 400 });
  b.addEventListener("click", () => { gone(); run(); });
  bar.addEventListener("keydown", (e) => { if (e.key === "Escape") gone(); });
  b.focus({ preventScroll: true });
  const wait = () => setTimeout(() => { if (bar.isConnected) { if (bar.matches(":hover") || b.matches(":focus-visible")) wait(); else gone(); } }, 8000);
  wait();
}

if (typeof document !== "undefined" && document.getElementById("panel-watch")) {
  TABS.push("watch");
  $("tab-watch").addEventListener("click", () => showTab("watch"));
  const saved = localStorage.getItem("watchBy");
  if (Object.hasOwn(WATCH_GROUPS, saved)) WATCH_BY = saved;

  $("watch-by").innerHTML = Object.entries(WATCH_GROUPS).map(([k, g]) => '<button type="button" data-by="' + k + '">' + g.label + "</button>").join("");
  $("watch-by").addEventListener("click", (e) => {
    const b = e.target.closest("[data-by]");
    if (!b || b.dataset.by === WATCH_BY) return;
    WATCH_BY = b.dataset.by;
    localStorage.setItem("watchBy", WATCH_BY);
    watchFlip(renderWatchlist);
  });

  $("watch-cols").innerHTML = '<span class="wl-ml">Order</span>' + Object.entries(WATCH_COLUMNS).map(([k, c]) =>
    '<button type="button" class="wl-sort" data-sort-key="' + k + '" aria-pressed="false" title="Sort. The third click restores the order">' + c.label +
    '<span class="sr-only"></span><i aria-hidden="true"></i></button>').join("");
  $("watch-cols").addEventListener("click", (e) => {
    const b = e.target.closest("[data-sort-key]");
    if (!b) return;
    const key = b.dataset.sortKey, first = WATCH_COLUMNS[key].first, cur = SORT.watch;
    if (!cur || cur.key !== key) SORT.watch = { key, dir: first };
    else if (cur.dir === first) SORT.watch = { key, dir: first === "asc" ? "desc" : "asc" };
    else delete SORT.watch;
    watchFlip(renderWatchlist);
  });

  $("watch-toggle-hidden").addEventListener("click", () => { WATCH_SHOW_HIDDEN = !WATCH_SHOW_HIDDEN; watchFlip(renderWatchlist); });
  $("watch-rows").addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]"), row = e.target.closest(".wl-row");
    if (!b || !row) return;
    const act = b.dataset.act, ticker = row.dataset.t;
    if (act === "open") openCompany(ticker, "watch");
    else if (act === "more") watchUnfold(ticker);
    else watchSetAside(ticker, act === "hide");
  });
  window.addEventListener("tabshown", (e) => {
    if (e.detail === "watch") watchEntrance();
    else document.querySelectorAll(".wl-bar-say").forEach(x => x.remove());   // its Undo belongs to this tab
  });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { watchDate, watchSameDay, watchWhen, watchGroups, watchEmptyText };
}
