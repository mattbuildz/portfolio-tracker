"use strict";

/* The filed numbers of a company, from SEC EDGAR (app/sec.py, GET
   /api/financials): the figures beside the chart on its page, their history as
   something coPlot (price.js) can draw, the refresh button, and the tile that
   lists every filed fact behind every number — form, date, accession number,
   link. company.js decides when each is shown.

   The top half of this file is pure (numbers in, text or geometry out) and is
   what scripts/test_financials.js checks; the bottom half touches the page. */

const FIN_METRICS = ["revenue", "gross_margin", "operating_margin", "eps", "fcf", "net_debt", "shares"];
const FIN_NAMES = {
  revenue: "Revenue", gross_margin: "Gross margin", operating_margin: "Operating margin",
  eps: "Diluted EPS", fcf: "Free cash flow", net_debt: "Net debt", shares: "Diluted shares",
};
const FIN_ROLE = { "3M": "three months", "6M": "six months", "9M": "nine months", FY: "year", "balance sheet": "balance sheet" };
const FIN_DEBT_TAGS = /Debt|Borrowings|CommercialPaper/;

/* ------------------------------------------------------------- pure half */

const finMinus = (s) => s.replace(/^-/, "\u2212");

/* The unit a series is shown in: billions, or millions for a company too small
   for that (below `floor`; dollar amounts wait for 3B so that 1.44B reads as
   1,437M, share counts switch at 0.95B). */
function finMoneyUnit(values, floor) {
  const peak = Math.max(0, ...values.filter(v => v !== null && v !== undefined).map(Math.abs));
  return peak >= (floor || 3e9) ? { div: 1e9, sym: "B" } : { div: 1e6, sym: "M" };
}

/* One value as it is printed on a bar, a label or a tooltip. `unit` is what
   finMoneyUnit returned for the same series. */
function finFmt(metric, v, unit) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "\u2013";
  if (metric === "gross_margin" || metric === "operating_margin") return finMinus(v.toFixed(1) + "%");
  if (metric === "eps") return finMinus(v.toFixed(2));
  const u = unit || finMoneyUnit([v]);
  const x = v / u.div, a = Math.abs(x);
  if (metric === "shares") return (x < 0 ? "\u2212" : "") + (u.sym === "B" ? a.toFixed(2) : a.toFixed(1));
  const dp = a >= (u.sym === "M" ? 100 : 1000) ? 0 : a >= 1 ? 1 : 2;
  return finMinus(dp === 0 && a >= 1000 ? Math.round(x).toLocaleString("en-US") : x.toFixed(dp));
}

/* An exact filed figure, for derivations and the sources table. */
function finRaw(v, unit) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "\u2013";
  const a = Math.abs(v), sign = v < 0 ? "\u2212" : "";
  if (unit === "USD/shares") return sign + "$" + a.toFixed(2);
  const pre = unit === "USD" ? "$" : "";
  if (a >= 1e9) return sign + pre + finTrim((a / 1e9).toFixed(3)) + "B";
  if (a >= 1e6) return sign + pre + finTrim((a / 1e6).toFixed(2)) + "M";
  return sign + pre + a.toLocaleString("en-US");
}
function finTrim(s) { return s.indexOf(".") < 0 ? s : s.replace(/0+$/, "").replace(/\.$/, ""); }

function finUnitOf(metric) { return metric === "eps" ? "USD/shares" : metric === "shares" ? "shares" : "USD"; }

/* Change of the last point against the one `back` periods earlier. */
function finChange(points, back, pct) {
  const n = points.length, last = points[n - 1], then = points[n - 1 - back];
  if (!last || !then || last.v === null || then.v === null) return null;
  if (pct) return then.v ? (last.v - then.v) / Math.abs(then.v) * 100 : null;
  return last.v - then.v;
}

/* Bars: one slot per period, a zero line, bars up for positive and down for
   negative values. Missing values leave an empty slot. `geo.hi` makes room above
   the tallest bar, `geo.bar` is the widest a bar may get. */
function finBars(values, geo) {
  const { W, H, L, R, T, B } = geo, n = values.length;
  const nums = values.filter(v => v !== null && v !== undefined);
  let lo = Math.min(0, ...nums), hi = Math.max(0, geo.hi || 0, ...nums);
  if (hi === lo) hi = lo + 1;
  const y = (v) => T + (H - T - B) * (hi - v) / (hi - lo);
  const slot = (W - L - R) / Math.max(1, n), w = Math.min(slot * 0.68, geo.bar || Infinity), zero = y(0);
  const bars = values.map((v, i) => {
    const x = L + slot * i + (slot - w) / 2;
    if (v === null || v === undefined) return { i, x, w, v: null };
    const top = Math.min(y(v), zero), h = Math.max(Math.abs(y(v) - zero), v === 0 ? 0 : 1);
    return { i, x, w, v, y: top, h, neg: v < 0, cx: x + w / 2, labelY: v < 0 ? top + h + 11 : top - 5 };
  });
  return { bars, zero, slot, y };
}

/* Lines on a shared scale. Gaps (null) break a line instead of dropping to zero. */
function finLines(lists, geo) {
  const { W, H, L, R, T, B } = geo, n = lists[0].length;
  const nums = lists.flat().filter(v => v !== null && v !== undefined);
  let lo = Math.min(...nums), hi = Math.max(...nums);
  const pad = (hi - lo) * 0.18 || 1;
  lo -= pad; hi += pad;
  const slot = (W - L - R) / Math.max(1, n);
  const x = (i) => L + slot * i + slot / 2;
  const y = (v) => T + 6 + (H - T - B - 12) * (hi - v) / (hi - lo);
  const paths = lists.map(vals => {
    let d = "", pen = false;
    vals.forEach((v, i) => {
      if (v === null || v === undefined) { pen = false; return; }
      d += (pen ? "L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1);
      pen = true;
    });
    return d;
  });
  return { paths, x, y, slot, lo, hi };
}

/* Axis labels: every slot when there is room, otherwise every `step`-th, counted
   from the newest so the last one always shows. */
function finLabelIdx(n, step = n > 8 ? 2 : 1) {
  const out = [];
  for (let i = n - 1; i >= 0; i -= step) out.unshift(i);
  return out;
}

/* How a number was obtained, in a sentence. */
function finDerivation(metric, p) {
  if (!p) return "";
  const src = p.src || [];
  const byRole = {};
  for (const s of src) if (!(s.role in byRole)) byRole[s.role] = s;
  if (metric === "net_debt") {
    const debt = src.filter(s => FIN_DEBT_TAGS.test(s.tag)).reduce((a, s) => a + s.val, 0);
    const cash = src.filter(s => !FIN_DEBT_TAGS.test(s.tag)).reduce((a, s) => a + s.val, 0);
    return src.some(s => FIN_DEBT_TAGS.test(s.tag))
      ? "Debt " + finRaw(debt, "USD") + " minus cash and short-term investments " + finRaw(cash, "USD")
      : "No debt filed; cash and short-term investments " + finRaw(cash, "USD");
  }
  if (metric === "gross_margin") return "Gross profit divided by revenue, both from the filings";
  if (metric === "operating_margin") return "Operating income divided by revenue, both from the filings";
  if (metric === "fcf") return "Operating cash flow minus capital expenditure, both from the filings";
  const roles = Object.keys(byRole);
  if (p.chip === "calculated" && roles.length === 2) {
    const [a, b] = roles;               // the longer period is listed first
    const unit = finUnitOf(metric);
    return finCap(FIN_ROLE[a]) + " " + finRaw(byRole[a].val, unit) + " minus " + FIN_ROLE[b] + " " + finRaw(byRole[b].val, unit);
  }
  if (p.chip === "calculated") return p.note || "Calculated from filed numbers";
  const s = src[0];
  return s ? "Reported in the " + s.form + " filed " + s.filed : "";
}
function finCap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

/* One row per filed fact behind the charts, merged across the metrics that use it. */
function finSourceRows(block) {
  const rows = new Map();
  block.periods.forEach((per, i) => {
    for (const metric of FIN_METRICS) {
      const p = (block.series[metric] || [])[i];
      if (!p) continue;
      for (const s of p.src) {
        const key = [per.end, s.tag, s.start, s.end, s.accn].join("|");
        let row = rows.get(key);
        if (!row) { row = { period: per.label, periodEnd: per.end, ...s, used: [] }; rows.set(key, row); }
        if (!row.used.includes(metric)) row.used.push(metric);
      }
    }
  });
  return [...rows.values()].sort((a, b) => (a.periodEnd < b.periodEnd ? 1 : a.periodEnd > b.periodEnd ? -1 : a.tag < b.tag ? -1 : 1));
}

function finFactUnit(tag) {
  return /PerShare|EarningsPerShare/.test(tag) ? "USD/shares" : /Shares/.test(tag) ? "shares" : "USD";
}

/* Every point of both blocks that rests on a filing. */
function finPoints(data) {
  return ["quarterly", "annual"].flatMap(k => {
    const b = data && data[k];
    return b ? b.periods.flatMap((per, i) => FIN_METRICS.map(m => ({ block: k, metric: m, per, p: (b.series[m] || [])[i] })).filter(x => x.p)) : [];
  });
}

/* The filings behind the numbers that came in after a day: [{accn, form, filed, url}], newest first. */
function finFilingsSince(data, day) {
  const seen = new Map();
  for (const { p } of finPoints(data)) for (const s of p.src) if (s.accn && s.filed > day && !seen.has(s.accn)) seen.set(s.accn, s);
  return [...seen.values()].sort((a, b) => (a.filed < b.filed ? 1 : -1));
}

/* A condition of the thesis next to the figure filed since. Only a condition that
   opens with one of the filed metrics and then compares it ("Gross margin below
   60%", "FY2026 revenue closes below $100B") can be answered; "AI revenue" or
   "revenue from China" is another number, so it gets nothing. Returns
   {metric, period, p, src} or null. */
const FIN_SPOKEN = [
  ["gross_margin", "gross margin|marża brutto"], ["operating_margin", "operating margin|marża operacyjna"],
  ["revenue", "revenue|sales|przychód|przychody"], ["eps", "(?:diluted )?eps"],
  ["fcf", "free cash flow|fcf|wolne przepływy(?: pieniężne)?"], ["net_debt", "net debt|dług netto"],
];
const FIN_COMPARES = "below|above|under|over|less|more|falls?|drops?|closes?|rises?|stays?|grows?|exceeds?|turns?|goes|is|<|>|" +
  "poniżej|powyżej|spad\\S*|rośnie|wzrośnie|przekr\\S*|zejdzie|schodzi|będzie|jest";
function finFiledSince(condition, data, day) {
  const text = String(condition || "").trim();
  const when = /^(?:(Q[1-4])\s*)?FY\s?(\d{2}|\d{4})\s+/i.exec(text), rest = when ? text.slice(when[0].length) : text;
  const hit = FIN_SPOKEN.find(([, words]) => new RegExp("^(?:total |gaap )?(?:" + words + ")(?: gaap| \\(gaap\\))?\\s*(?:" + FIN_COMPARES + ")(?=[\\s$\\d]|$)", "i").test(rest));
  if (!hit || !day) return null;
  const fy = when ? 2000 + Number(when[2]) % 100 : null;
  const found = finPoints(data).filter(x => x.metric === hit[0] && x.p.src.some(s => s.filed > day) &&
    (!when ? x.block === "quarterly" : x.per.fy === fy && (when[1] ? "Q" + x.per.q === when[1].toUpperCase() : x.block === "annual")));
  const last = found[found.length - 1];
  return last ? { metric: hit[0], period: last.per.label, p: last.p, src: last.p.src.find(s => s.filed > day) } : null;
}

/* What a refresh brought, in a sentence. */
function finWhatChanged(before, after) {
  if (after.stale) return "The SEC could not be reached, so these are still the figures downloaded before.";
  if (!before || !before.available) return after.available ? "The first copy is here." : "";
  if (!after.available) return "";
  if (after.fetched_at === before.fetched_at) return "This copy is less than a minute old.";
  const key = x => x.block + x.metric + x.per.end, old = new Map(finPoints(before).map(x => [key(x), x.p.v]));
  const had = new Set(finPoints(before).flatMap(x => x.p.src.map(s => s.accn)));
  const filings = new Map(finPoints(after).flatMap(x => x.p.src).filter(s => !had.has(s.accn)).map(s => [s.accn, s.form + " filed " + s.filed]));
  const restated = finPoints(after).filter(x => old.has(key(x)) && old.get(key(x)) !== x.p.v).length;
  const added = after.quarterly.periods.map(p => p.label).filter(l => !before.quarterly.periods.some(p => p.label === l));
  const parts = [filings.size ? "New: " + [...filings.values()].join(", ") : "", added.length ? added.join(", ") + " added" : "",
    restated ? restated + (restated === 1 ? " figure" : " figures") + " changed" : ""].filter(Boolean);
  return parts.length ? parts.join(" \u00b7 ") + "." : "Nothing new" + (after.latest_filed ? " since the filing of " + after.latest_filed : "") + ".";
}

/* ------------------------------------------------------------ page half */

const FIN = { cache: new Map(), mode: "quarterly", filter: "all", focus: null, said: new Map() };   // said: what the last refresh brought, by ticker
const FIN_TTL = 10 * 60 * 1000;

const finChip = (chip) => '<span class="fin-chip ' + (chip === "sec" ? "sec" : "calc") + '">' + (chip === "sec" ? "SEC" : "Calculated") + "</span>";
const finSafeUrl = (u) => (typeof u === "string" && u.startsWith("https://www.sec.gov/") ? u : "");
const finLink = (s, text) => (finSafeUrl(s.url) ? '<a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer">' + esc(text) + "</a>" : esc(text));
const finData = (ticker) => (FIN.cache.get(ticker) || {}).data;
const finHas = (data, mode) => !!(data && data.available && data[mode === "yearly" ? "annual" : "quarterly"].periods.length);

/* Quarters or years, whichever is chosen; the other one when the file has only that. */
function finMode(data) { return finHas(data, FIN.mode) ? FIN.mode : FIN.mode === "yearly" ? "quarterly" : "yearly"; }
function finBlock(data, mode) { return finHas(data, mode || finMode(data)) ? data[(mode || finMode(data)) === "yearly" ? "annual" : "quarterly"] : null; }

function finUnits(S) {
  const of = (m, floor) => finMoneyUnit(S[m].map(p => p && p.v), floor);
  return { revenue: of("revenue"), fcf: of("fcf"), net_debt: of("net_debt"), shares: of("shares", 0.95e9) };
}

/* Asks the server (which asks the SEC once a day, or now when `force`), then has the page redraw what rests on it. */
async function loadFinancials(ticker, force) {
  const hit = FIN.cache.get(ticker);
  if (!force && hit && hit.data.available && Date.now() - hit.at < FIN_TTL) return figuresArrived(ticker);
  const before = hit && hit.data;
  try {
    const data = await api("/api/financials?" + (force ? "refresh=1&" : "") + "ticker=" + encodeURIComponent(ticker));
    FIN.cache.set(ticker, { at: Date.now(), data });
    if (force) FIN.said.set(ticker, finWhatChanged(before, data));
  } catch (err) {
    const why = "The SEC data could not be loaded: " + (err.message || "unavailable") + ".";
    if (before) FIN.said.set(ticker, why); else FIN.cache.set(ticker, { at: 0, data: { available: false, reason: "failed", message: why } });
  }
  figuresArrived(ticker);                                                  // company.js
}

async function refreshFinancials(ticker) {
  const btn = $("fin-refresh");
  btn.disabled = true; btn.textContent = "Checking the SEC\u2026";
  await loadFinancials(ticker, true);
  if (COMPANY === ticker && $("fin-refresh")) $("fin-refresh").focus({ preventScroll: true });
}

/* The six histories the filed numbers make; margins are two of them on one chart. */
const FIN_CARDS = ["revenue", "margins", "eps", "fcf", "net_debt", "shares"];
const finKey = (card) => (card === "margins" ? "operating_margin" : card);

/* The figures beside the chart: the newest period of each history that has any. */
function finFigures(data, mode) {
  const block = finBlock(data, mode || (finHas(data, "quarterly") ? "quarterly" : "yearly"));
  if (!block) return [];
  const unit = finUnits(block.series);
  return FIN_CARDS.filter(c => block.series[finKey(c)].some(Boolean) || (c === "margins" && block.series.gross_margin.some(Boolean))).map(c => {
    const m = c === "margins" && !block.series.operating_margin.some(Boolean) ? "gross_margin" : finKey(c), pts = block.series[m];
    let i = pts.length - 1;
    while (i > 0 && !pts[i]) i--;                                          // the newest one filed
    return { id: "f_" + c, name: c === "margins" ? FIN_NAMES[m] : FIN_NAMES[c], value: finTipValue(m, pts[i].v, unit[m]), sub: block.periods[i].label };
  });
}

/* The line under those figures: when the copy is from, what the last refresh brought, and the button. */
function finRailNote(ticker) {
  const data = finData(ticker);
  if (!data) return '<p class="hint">Loading filed numbers from the SEC\u2026</p>';
  const said = FIN.said.get(ticker), again = data.reason === "no_cik" ? "" :
    '<button type="button" class="btn fin-refresh" id="fin-refresh" title="Download the SEC file again now instead of waiting for the 24-hour cache">Refresh from SEC</button>';
  const when = data.fetched_at ? "Downloaded " + whenText(data.fetched_at) + (data.latest_filed ? " \u00b7 last filing " + data.latest_filed : "") : "";
  return (data.available ? "" : '<p class="hint">' + (data.reason === "failed" ? "" : "<b>No SEC filings to show.</b> ") + esc(data.message || "Nothing came back from the SEC.") + "</p>") +
    '<div class="co-sec-row">' + again + '<p class="hint" role="status">' + esc(when) +
    (said || data.stale ? '<b class="' + (data.stale ? "warn" : "") + '">' + esc(said || "Offline copy: the SEC could not be reached.") + "</b>" : "") + "</p></div>";
}

function finCardSpec(metric, block, unit) {
  const periods = block.periods, S = block.series, yearly = !periods.some(p => p.q);
  const back = yearly ? 1 : 4, last = periods[periods.length - 1] || {};
  const name = yearly ? last.label : "Q" + last.q;
  const sign = (x) => (x >= 0 ? "up" : "down");
  const chipsOf = (...names) => {
    const set = new Set();
    names.forEach(n => (S[n] || []).forEach(p => p && set.add(p.chip)));
    return ["sec", "calculated"].filter(c => set.has(c));
  };
  switch (metric) {
    case "revenue": {
      const ch = finChange(S.revenue, back, true);
      return { title: "Revenue, $" + unit.revenue.sym, chips: chipsOf("revenue"),
        sub: ch === null ? "Total revenue as filed" : name + " " + sign(ch) + " " + Math.abs(ch).toFixed(1) + "% on the year before" };
    }
    case "margins": {
      const g = finChange(S.operating_margin, back, false);
      return { title: "Margins", chips: chipsOf("gross_margin", "operating_margin"),
        sub: g === null ? "Gross and operating margin" : "Operating margin " + sign(g) + " " + Math.abs(g).toFixed(1) + " pp in a year" };
    }
    case "eps": {
      const q4 = !yearly && (S.eps || []).some(p => p && p.chip === "calculated");
      return { title: "Diluted EPS, $", chips: chipsOf("eps"),
        sub: (q4 ? "Q4 is the year minus nine months" : "Earnings per diluted share, as filed") + finSplitHint(S.eps) };
    }
    case "fcf":
      return { title: "Free cash flow, $" + unit.fcf.sym, chips: chipsOf("fcf"), sub: "Operating cash flow minus capex" };
    case "net_debt": {
      const ch = finChange(S.net_debt, back, false), lastv = ((S.net_debt || []).slice(-1)[0] || {}).v;
      return { title: "Net debt, $" + unit.net_debt.sym, chips: chipsOf("net_debt"),
        sub: "Debt minus cash and short-term investments" + (ch === null ? "" : ", " + (ch <= 0 ? "down $" : "up $") + finFmt("net_debt", Math.abs(ch), unit.net_debt) + unit.net_debt.sym + " in a year") +
          (lastv !== undefined && lastv < 0 ? " (net cash)" : "") };
    }
    default: {
      const avg = (S.shares || []).some(p => p && /Full-year average/.test(p.note));
      return { title: "Diluted shares, " + unit.shares.sym, chips: chipsOf("shares"),
        sub: (avg ? "Q4 bars show the full-year average" : "Weighted-average diluted shares") + finSplitHint(S.shares) };
    }
  }
}

const finSplitHint = (points) => ((points || []).some(p => p && /split/.test(p.note)) ? ". Dashed bars: before a stock split, not adjusted" : "");

/* One history as coPlot draws it, with its title, line below it and chips. */
function finPlotSpec(card, block, click) {
  const S = block.series, unit = finUnits(S), head = finCardSpec(card, block, unit);
  const top = (per) => "<b>" + esc(per.label) + " \u00b7 period ended " + esc(per.end) + "</b>";
  const line = (m, p) => "<br>" + FIN_NAMES[m] + ' <span class="num">' + finTipValue(m, p && p.v, unit[m]) + "</span>";
  const base = { ...head, click, ask: "Show the filings behind it" };
  if (card === "margins") {
    const g = S.gross_margin, o = S.operating_margin, pc = v => finFmt("gross_margin", v);
    return { ...base, key: [["ink", "gross margin"], ["blue", "operating margin"]],
      lines: [{ tone: "ink", vals: g.map(p => p && p.v), fmt: pc }, { tone: "blue", vals: o.map(p => p && p.v), fmt: pc }].filter(l => l.vals.some(v => v !== null)),
      items: block.periods.map((per, i) => ({ name: per.label, group: per.fy, v: null, label: "gross " + pc(g[i] && g[i].v) + ", operating " + pc(o[i] && o[i].v),
        tip: top(per) + line("gross_margin", g[i]) + line("operating_margin", o[i]) +
          '<div class="fin-tip-how">' + finChip("calculated") + " Divided from filed revenue, gross profit and operating income</div>" + finTipSource(o[i] || g[i]) })) };
  }
  return { ...base, items: block.periods.map((per, i) => {
    const p = S[card][i];
    return p ? { name: per.label, group: per.fy, v: p.v, label: finFmt(card, p.v, unit[card]), tone: (p.chip === "sec" ? "" : "light") + (/split/.test(p.note) ? " unadj" : ""),
      tip: top(per) + line(card, p) + '<div class="fin-tip-how">' + finChip(p.chip) + " " + esc(finDerivation(card, p)) + "</div>" + finTipNotes(p) + finTipSource(p) }
      : { name: per.label, group: per.fy, v: null, label: "\u2013", tip: top(per) + '<div class="fin-tip-how">Not in the SEC file for this period</div>' };
  }) };
}

function finTipValue(metric, v, u) {
  if (v === null || v === undefined) return "\u2013";
  if (metric === "eps") return (v < 0 ? "\u2212" : "") + "$" + finFmt("eps", Math.abs(v));
  if (/margin/.test(metric)) return finFmt(metric, v);
  if (metric === "shares") return finFmt("shares", v, u) + u.sym;
  return (v < 0 ? "\u2212" : "") + "$" + finFmt(metric, Math.abs(v), u) + u.sym;
}

/* Notes worth a line of their own: a figure that is not a quarter's own (the
   year's average) and a per-share figure from before a split. The derivation of
   a calculated figure is already said in its sentence. */
function finTipNotes(p) {
  return (p.note || "").split("; ").filter(part => part && (p.chip === "sec" || /split/.test(part)))
    .map(part => '<div class="fin-tip-how">' + esc(part) + "</div>").join("");
}

function finTipSource(p) {
  const s = p && p.src && p.src[0];
  return s ? '<div class="fin-tip-src">' + esc(s.form + " " + s.accn + " \u00b7 filed " + s.filed) + "<br>Click for all filings</div>" : "";
}

/* ---- the "Filed facts" tile ---- */
function finTile(data) {
  const block = finBlock(data);
  return '<div class="fin-key"><span>' + finChip("sec") + " taken straight from a filing</span><span>" + finChip("calculated") + " our arithmetic on filed numbers, lighter bars</span></div>" +
    (data.stale ? '<div class="fin-stale"><b>Offline copy.</b> The SEC could not be reached, so this is the file downloaded on ' + esc((data.fetched_at || "").slice(0, 10)) + ".</div>" : "") +
    finSummary(data, block) +
    '<div id="fin-src-body"></div><p class="fin-foot">' + esc(data.entity || data.ticker) + " \u00b7 SEC EDGAR company facts" + (data.as_of ? " \u00b7 latest period ends " + esc(data.as_of) : "") +
      (data.latest_filed ? " \u00b7 last filing " + esc(data.latest_filed) : "") +
      (data.fetched_at ? " \u00b7 downloaded " + esc(data.fetched_at.replace("T", " ").replace(/:\d\d\+00:00$/, " UTC")) : "") +
      ' \u00b7 <a href="https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&amp;CIK=' + encodeURIComponent(data.cik) +
      '&amp;type=10-&amp;dateb=&amp;owner=include&amp;count=40" target="_blank" rel="noopener noreferrer">All filings on EDGAR</a></p>';
}

/* Where the newest figure comes from, and the latest complete fiscal year. */
function finSummary(data, block) {
  const rev = block.series.revenue, last = rev.length - 1, p = rev[last], per = block.periods[last];
  const links = (pt) => pt.src.filter((s, i, all) => all.findIndex(x => x.accn === s.accn) === i).map(s => finLink(s, s.form + " " + s.accn)).join(" ");
  const unit = finUnits(block.series);
  const newest = p ? '<div class="fin-sum-row"><b class="num">Revenue, ' + esc(per.label) + ": " + finTipValue("revenue", p.v, unit.revenue) + "</b>" +
    finChip(p.chip) + '<span class="fin-sum-how">' + esc(finDerivation("revenue", p)) + '</span><span class="fin-sum-links">' + links(p) + "</span></div>" : "";
  const a = finBlock(data, "yearly");
  let tiles = "";
  if (a) {
    const at = a.periods.length - 1, S = a.series, u = finUnits(S), growth = at ? finChange(S.revenue, 1, true) : null;
    tiles = '<div class="fin-year"><div class="fin-year-h">Fiscal year ' + esc(a.periods[at].label) + '</div><div class="fin-tiles">' +
      ["revenue", "gross_margin", "operating_margin", "eps", "fcf"].map(m => {
        const pt = S[m][at];
        return pt ? '<div class="fin-tile"><div class="fin-tile-l">' + FIN_NAMES[m] + '</div><div class="fin-tile-v num">' + finTipValue(m, pt.v, u[m]) + '</div><div class="fin-tile-s">' +
          (m === "revenue" && growth !== null ? '<span class="num">' + pct(growth, 1) + " y/y</span> " : "") + finChip(pt.chip) + '</div><div class="fin-tile-src">' + links(pt) + "</div></div>" : "";
      }).join("") + "</div></div>";
  }
  return '<div class="fin-summary">' + newest + tiles + "</div>";
}

/* Every filed fact behind the figures, with a filter; the rows of the bar that was pressed are marked. */
function drawFinSources(block) {
  const body = $("fin-src-body");
  if (!body) return;
  const rows = finSourceRows(block).filter(r => FIN.filter === "all" || r.used.includes(FIN.filter));
  body.innerHTML =
    '<div class="fin-src-tools"><b>' + rows.length + " filed facts" + (FIN.filter === "all" ? "" : " for " + esc(FIN_NAMES[FIN.filter])) + '</b><label>Show <select id="fin-src-filter"><option value="all">all metrics</option>' +
    FIN_METRICS.map(m => '<option value="' + m + '"' + (m === FIN.filter ? " selected" : "") + ">" + esc(FIN_NAMES[m]) + "</option>").join("") +
    '</select></label><span class="hint">Every figure above is one of these facts or arithmetic on them. The accession number opens the filing on sec.gov.</span></div>' +
    '<div class="fin-src-scroll" tabindex="0" role="region" aria-label="Filed facts"><table class="fin-table"><thead><tr><th>Period</th><th>Used for</th><th>Fact</th><th class="r">Value</th><th>XBRL tag</th><th>Form</th><th>Filed</th><th>Accession</th></tr></thead><tbody>' +
    rows.map(r => "<tr" + (FIN.focus === r.periodEnd ? ' class="hl"' : "") + "><td>" + esc(r.period) + "</td><td>" + r.used.map(m => esc(FIN_NAMES[m])).join(", ") + "</td><td>" +
      esc(r.role === "balance sheet" ? "balance sheet at " + r.end : finCap(FIN_ROLE[r.role] || r.role) + " " + r.start + " \u2192 " + r.end) +
      '</td><td class="r num">' + esc(finRaw(r.val, finFactUnit(r.tag))) + '</td><td class="tag">' + esc(r.tag) + "</td><td>" + esc(r.form) + '</td><td class="num">' + esc(r.filed) + '</td><td class="num">' +
      finLink(r, r.accn) + "</td></tr>").join("") + "</tbody></table></div>";
  $("fin-src-filter").addEventListener("change", (e) => {
    FIN.filter = e.target.value; FIN.focus = null;
    drawFinSources(block);
    $("fin-src-filter").focus();
  });
  const hl = body.querySelector("tr.hl");
  if (hl) body.querySelector(".fin-src-scroll").scrollTop = hl.offsetTop - 60;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { finMoneyUnit, finFmt, finRaw, finChange, finBars, finLines, finLabelIdx, finDerivation, finSourceRows,
    finFilingsSince, finFiledSince, finWhatChanged };
}
