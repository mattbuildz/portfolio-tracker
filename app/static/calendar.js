"use strict";

/* Calendar tab: the next earnings date of every researched company, held or
   watched, on a calendar you can show by day, week or month. It opens on the
   current week. The date is the profile's `earnings` block (profil.json,
   written by the analysis skill), sent with SERVER.research; the app never
   types or edits it. A date already gone stays on the calendar, dimmed: it
   means the profile wants refreshing after the report.

   Loaded after app.js (TABS, showTab, $, SERVER) and company.js (openCompany,
   esc). Hidden like the watchlist when no research folder is configured. */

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
    if (at === null) { undated.push(c); continue; }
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

function localToday() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

let CAL_VIEW = "week", CAL_DAY = null;   // CAL_DAY null: today, so a tab left open rolls over at midnight

function renderCalendar() {
  const research = (SERVER && SERVER.research) || { enabled: false, companies: [] };
  $("tab-cal").hidden = !research.enabled;
  if (!research.enabled) return;

  const today = localToday(), day = CAL_DAY || today;
  const { rows, undated } = calendarRows(research.companies, today);
  const byDay = {};
  for (const c of rows) (byDay[c.earnings.next] = byDay[c.earnings.next] || []).push(c);

  const range = calendarRange(CAL_VIEW, day);
  $("cal-title").textContent = range.title;
  for (const b of $("cal-views").children) {
    b.classList.toggle("active", b.dataset.view === CAL_VIEW);
    b.setAttribute("aria-pressed", String(b.dataset.view === CAL_VIEW));
  }
  $("cal-grid").className = "cal-grid " + CAL_VIEW;
  $("cal-grid").innerHTML = (CAL_VIEW === "month" ? range.days.slice(0, 7).map(d => '<div class="cal-dow">' +
      new Date(utcDay(d)).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" }) + "</div>").join("") : "") +
    range.days.map(d => calendarCell(d, byDay[d] || [], today, day)).join("");

  const next = rows.find(c => c.days >= 0);
  const notes = [];
  if (!rows.length) notes.push("No researched company has an earnings date yet. The date comes from the <code>earnings</code> block of each <code>profil.json</code>.");
  else if (next) notes.push('Next report: <button type="button" class="linklike" data-day="' + esc(next.earnings.next) + '">' +
    esc(next.ticker) + " · " + esc(next.earnings.next) + "</button>.");
  if (undated.length) notes.push("No earnings date in the profile: " + esc(undated.map(c => c.ticker).join(", ")) + ".");
  $("cal-note").innerHTML = notes.join(" ");
}

function calendarCell(d, list, today, anchor) {
  const dt = new Date(utcDay(d));
  const label = CAL_VIEW === "week" ? dt.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", timeZone: "UTC" }) : String(dt.getUTCDate());
  const cls = "cal-cell" + (d === today ? " today" : "") + (CAL_VIEW === "month" && d.slice(0, 7) !== anchor.slice(0, 7) ? " other" : "");
  return '<div class="' + cls + '">' +
    '<button type="button" class="cal-date" data-day="' + d + '" title="Show this day">' + label + "</button>" +
    list.map(calendarEvent).join("") + "</div>";
}

function calendarEvent(c) {
  const e = c.earnings, full = CAL_VIEW !== "month";
  const when = c.days === 0 ? "today" : c.days > 0 ? "in " + c.days + (c.days === 1 ? " day" : " days") :
    "passed " + -c.days + (c.days === -1 ? " day" : " days") + " ago — refresh the profile";
  const title = [c.name, e.next, when, e.confirmed ? "confirmed" : "estimate", e.source].filter(Boolean).join(" · ");
  return '<button type="button" class="cal-ev ' + (e.confirmed ? "conf" : "est") + (c.days < 0 ? " past" : "") +
    '" data-t="' + esc(c.ticker) + '" title="' + esc(title) + '"><b>' + esc(c.ticker) + "</b>" +
    (full ? "<span>" + esc(c.name) + (c.held ? " · held" : "") + "</span>" +
      "<span>" + esc(e.period || "") + (e.period && e.time ? " · " : "") + esc(e.time || "") + "</span>" +
      '<span class="badge ' + (e.confirmed ? "badge-income" : "badge-split") + '">' + (e.confirmed ? "Confirmed" : "Estimate") + "</span>" : "") +
    "</button>";
}

if (typeof document !== "undefined" && document.getElementById("panel-cal")) {
  TABS.push("cal");
  $("tab-cal").addEventListener("click", () => showTab("cal"));
  const step = (dir) => () => { CAL_DAY = calendarShift(CAL_VIEW, CAL_DAY || localToday(), dir, localToday()); renderCalendar(); };
  $("cal-prev").addEventListener("click", step(-1));
  $("cal-next").addEventListener("click", step(1));
  $("cal-today").addEventListener("click", () => { CAL_DAY = null; renderCalendar(); });
  $("cal-views").addEventListener("click", (e) => {
    const b = e.target.closest("[data-view]");
    if (b) { CAL_VIEW = b.dataset.view; renderCalendar(); }
  });
  $("cal-grid").addEventListener("click", (e) => {
    const ev = e.target.closest("[data-t]"), date = e.target.closest("[data-day]");
    if (ev) return openCompany(ev.dataset.t, "cal");
    if (date) { CAL_VIEW = "day"; CAL_DAY = date.dataset.day; renderCalendar(); }   // a day's number opens that day
  });
  $("cal-note").addEventListener("click", (e) => {
    const b = e.target.closest("[data-day]");
    if (b) { CAL_DAY = b.dataset.day; renderCalendar(); }   // keeps the view, moves to the report
  });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { calendarRows, calendarRange, calendarShift };
}
