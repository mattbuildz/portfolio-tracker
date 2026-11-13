"use strict";

/* The Report and Sources tabs of the company view.

   A company profile (profil.json) may carry an article — `report` — whose text
   cites its sources by label, and the table behind those labels:

     report.gist        the short version, an array of paragraphs
     report.sections    [{id, label, title, blocks: [{type, ...}]}]
                        block types: p {text}, list {items}, chart {ref}, kpis {items}
     citations          {"c7": {source: "s3", quote: "…", where: "Item 2, MD&A"}}
     glossary           {"backlog": "orders accepted and not yet delivered"}
     sources            [{key: "s3", doc, id, date, trust, url, publisher, kind, accessed, path}]

   In running text, [c7] is a footnote and [g:backlog] or [g:backlog|shown text]
   is a term with a definition. The numbers 1, 2, 3 are not stored: they are
   given in order of first appearance, so adding or dropping a source never
   leaves a gap or a wrong number behind.

   The first half of this file is pure (no DOM) so `node scripts/test_report.js`
   can test it; the second half draws, and leans on company.js. Everything from
   the profile is escaped before it reaches the page, and a link is followed
   only when it is http(s). */

const RP_CITE = /\[(c\d[\w-]*)\]/g;
const RP_TERM = /\[g:([\w-]+)(?:\|([^\]]*))?\]/g;
const RP_WORDS_PER_MINUTE = 200;

const rpEsc = (s) => String(s === null || s === undefined ? "" : s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const rpUrl = (u) => (/^https?:\/\/[^\s"'<>]+$/i.test(String(u || "")) ? String(u) : null);
const rpList = (v) => (Array.isArray(v) ? v : v === undefined || v === null || v === "" ? [] : [v]);
const rpHas = (obj, key) => Object.prototype.hasOwnProperty.call(obj || {}, key);

/* ------------------------------------------------------------- pure half */

/* Every string of running text, in reading order — the order footnotes are numbered in. */
function reportTexts(report) {
  const out = [];
  if (!report) return out;
  for (const g of rpList(report.gist)) out.push(String(g));
  for (const s of rpList(report.sections)) {
    for (const b of rpList(s.blocks)) {
      if (b.type === "list") for (const it of rpList(b.items)) out.push(String(it));
      else if (b.type === undefined || b.type === "p") out.push(String(b.text || ""));
    }
  }
  return out;
}

/* {"c7": 1, "c2": 2, …} by first appearance. An id with no citation behind it
   gets no number (the page shows it as a visible gap, not as a wrong number). */
function numberCitations(report, citations) {
  const numbers = Object.create(null);
  let n = 0;
  for (const text of reportTexts(report)) {
    for (const m of text.matchAll(RP_CITE)) {
      if (m[1] in numbers) continue;
      if (citations && !rpHas(citations, m[1])) continue;
      numbers[m[1]] = ++n;
    }
  }
  return numbers;
}

function readingMinutes(report) {
  if (!report) return 0;
  if (Number(report.read_minutes) > 0) return Math.round(Number(report.read_minutes));
  const titles = rpList(report.sections).map(s => String(s.title || ""));
  const words = reportTexts(report).concat(titles).join(" ")
    .replace(RP_CITE, "").replace(RP_TERM, (_, k, shown) => shown || k).split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / RP_WORDS_PER_MINUTE));
}

/* Which of the three kinds of source a source is. `kind` wins; an older profile
   without it is sorted by where it lives (a file in the vault) and by its trust
   label (A is a filing or the company's own release). */
function sourceKind(s) {
  if (s.path || s.kind === "vault") return "vault";
  if (s.kind === "filing" || s.kind === "company") return "company";
  if (s.kind === "analyst" || s.kind === "press" || s.kind === "other") return "press";
  return String(s.trust || "").toUpperCase() === "A" ? "company" : "press";
}

const RP_GROUPS = [
  { id: "company", title: "Company and regulator documents" },
  { id: "press", title: "Analysts and press" },
  { id: "vault", title: "From your vault" },
  { id: "uncited", title: "Read, not cited" },
];

/* The sources in four groups. "Read, not cited" is derived: once the profile has
   a report, a source no footnote points at lands there — it cannot drift away
   from the text. A profile without a report has no way to say what was cited, so
   it gets the three kinds only. */
function sourceGroups(profile) {
  const sources = rpList(profile && profile.sources);
  const citations = (profile && profile.citations) || {};
  const numbers = numberCitations(profile && profile.report, citations);
  const citedBy = Object.create(null);
  for (const id of Object.keys(numbers)) {
    const key = citations[id] && citations[id].source;
    if (key) (citedBy[key] = citedBy[key] || []).push(numbers[id]);
  }
  const hasReport = Object.keys(numbers).length > 0;
  const buckets = { company: [], press: [], vault: [], uncited: [] };
  for (const s of sources) {
    const cited = s.key && citedBy[s.key] ? citedBy[s.key].slice().sort((a, b) => a - b) : [];
    const item = Object.assign({}, s, { cited });
    buckets[hasReport && !cited.length ? "uncited" : sourceKind(s)].push(item);
  }
  for (const id of ["company", "press", "vault"]) {
    buckets[id].sort((a, b) => (a.cited[0] || Infinity) - (b.cited[0] || Infinity));
  }
  return RP_GROUPS.map(g => Object.assign({}, g, { items: buckets[g.id] }));
}

/* Running text to HTML: escaped first, then the markers become buttons. `ctx`
   carries numbers, citations, glossary and `seen` (which ids already have their
   anchor, so a later "show in the text" lands on the first mention). */
function markText(text, ctx) {
  let html = rpEsc(text);
  html = html.replace(RP_TERM, (_, key, shown) => {
    const def = rpHas(ctx.glossary, key) ? ctx.glossary[key] : null;
    const label = shown || rpEsc(key);
    return def ? '<button type="button" class="rp-term" data-term="' + rpEsc(key) + '">' + label + "</button>" : label;
  });
  return html.replace(RP_CITE, (_, id) => {
    const n = ctx.numbers[id];
    if (!n) return '<span class="rp-fn-missing" title="no citation for ' + rpEsc(id) + '">[?]</span>';
    const anchor = ctx.seen[id] ? "" : ' id="fn-ref-' + rpEsc(id) + '"';
    ctx.seen[id] = true;
    return '<button type="button" class="rp-fn" data-fn="' + rpEsc(id) + '"' + anchor + ' aria-expanded="false">' + n + "</button>";
  });
}

/* The wording a report block may replace on a chart: strings only, nothing else. */
function chartOverrides(block) {
  const out = {};
  for (const k of ["title", "subtitle", "note", "source"]) {
    if (typeof block[k] === "string") out[k] = block[k];
  }
  return out;
}

/* Further documents behind one source (a result is often a press release and a
   filing). Only http(s) links, whatever the file holds. */
function alsoUrls(s) {
  return rpList(s && s.also_urls).map(rpUrl).filter(Boolean);
}

function sourceHost(s) {
  if (s.publisher) return String(s.publisher);
  try { return new URL(s.url).hostname.replace(/^www\./, ""); } catch (e) { return ""; }
}

/* ------------------------------------------------------------ drawing half */

const rpSay = (en) => (typeof say === "function" ? say(en) : en);

const trustChip = (t) => {
  const letter = /^[ABCD]$/i.test(String(t || "")) ? String(t).toUpperCase() : "";
  return letter ? '<span class="rp-trust t-' + letter.toLowerCase() + '" title="' + rpEsc(rpSay("Trust")) + " " + letter + '">' + letter + "</span>" : "";
};

function reportContext(p) {
  const citations = p.citations || {};
  return { numbers: numberCitations(p.report, citations), citations, glossary: p.glossary || {}, seen: {},
           sources: Object.fromEntries(rpList(p.sources).filter(s => s.key).map(s => [s.key, s])) };
}

function renderReport(p) {
  const report = p.report;
  if (!report) {
    return '<section class="card co-section co-empty"><div class="card-title">' + rpEsc(rpSay("No report yet")) + "</div>" +
      '<p class="hint">' + rpEsc(rpSay("The report is written with the full analysis.")) + "</p></section>";
  }
  const ctx = reportContext(p);
  const minutes = readingMinutes(report);
  const sections = rpList(report.sections);
  const gist = rpList(report.gist);

  const gistCard = gist.length ?
    '<section class="card co-section rp-gist"><div class="co-section-head"><span class="glance-tag">' + rpEsc(rpSay("Gist")) + "</span>" +
    '<span class="hint">' + rpEsc(minutes + " " + rpSay("min read")) + "</span></div>" +
    gist.map(t => '<p class="rp-p">' + markText(t, ctx) + "</p>").join("") + "</section>" : "";

  const toc = sections.length > 1 ?
    '<nav class="card rp-toc" aria-label="' + rpEsc(rpSay("In this report")) + '"><div class="rp-toc-title">' + rpEsc(rpSay("In this report")) + "</div><ol>" +
    sections.map((s, i) => '<li><a href="#rp-s-' + rpEsc(s.id || i) + '" data-goto="rp-s-' + rpEsc(s.id || i) + '">' + rpEsc(s.title || s.label || "") + "</a></li>").join("") +
    "</ol></nav>" : "";

  const body = sections.map((s, i) => {
    const blocks = rpList(s.blocks).map(b => {
      if (b.type === "list") return '<ul class="rp-list">' + rpList(b.items).map(it => "<li>" + markText(it, ctx) + "</li>").join("") + "</ul>";
      if (b.type === "chart") return typeof chartHtml === "function" ? chartHtml(p, b.ref, chartOverrides(b)) : "";
      if (b.type === "kpis") return '<div class="kpi-row co-kpis">' + rpList(b.items).map(k => tile(k.label, k.value, k.sub, "kpi-soft")).join("") + "</div>";
      return '<p class="rp-p">' + markText(b.text, ctx) + "</p>";
    }).join("");
    return '<article class="card rp-section" id="rp-s-' + rpEsc(s.id || i) + '">' +
      '<div class="rp-kicker">' + rpEsc(String(i + 1).padStart(2, "0") + (s.label ? " · " + s.label : "")) + "</div>" +
      '<h3 class="rp-title">' + rpEsc(s.title || "") + "</h3>" + blocks + "</article>";
  }).join("");

  return gistCard + '<div class="rp-layout">' + toc + '<div class="rp-body">' + body + "</div></div>";
}

function renderSources(p) {
  const groups = sourceGroups(p).filter(g => g.items.length);
  const legend = [["A", "Filing or the company's own release"], ["B", "Named analyst at an institution"],
                  ["C", "Large financial portal"], ["D", "Blog or aggregator"]];
  const head = '<section class="card co-section rp-legend"><div class="co-section-head"><span class="card-title">' + rpEsc(rpSay("Sources")) + "</span>" +
    '<span class="hint">' + rpEsc(rpSay("How much to trust a source")) + "</span></div><div class=\"rp-legend-row\">" +
    legend.map(([t, d]) => trustChip(t) + "<span>" + rpEsc(rpSay(d)) + "</span>").join("") + "</div></section>";
  if (!groups.length) {
    return head + '<section class="card co-section co-empty"><p class="hint">' + rpEsc(rpSay("This profile lists no sources.")) + "</p></section>";
  }
  return head + groups.map(g => {
    const items = g.items.map(sourceItem).join("");
    const title = rpSay(g.title) + " · " + g.items.length;
    return g.id === "uncited"
      ? '<details class="card co-section rp-group"><summary class="card-title">' + rpEsc(title) + '</summary><ul class="rp-srcs">' + items + "</ul></details>"
      : '<section class="card co-section rp-group"><div class="co-section-head"><span class="card-title">' + rpEsc(title) + '</span></div><ul class="rp-srcs">' + items + "</ul></section>";
  }).join("");
}

function sourceItem(s) {
  const url = rpUrl(s.url);
  const host = sourceHost(s);
  const meta = [host, s.date, s.id && s.id !== "vault" ? s.id : "", s.accessed ? rpSay("accessed") + " " + s.accessed : "", s.path ? s.path : ""]
    .filter(Boolean).map(rpEsc).join(" · ");
  const also = alsoUrls(s).map(u => '<a class="btn" href="' + rpEsc(u) + '" target="_blank" rel="noopener">' +
    rpEsc(decodeURIComponent(u.split("/").pop() || u).slice(0, 40)) + " ↗</a>").join("");
  const cited = s.cited && s.cited.length ?
    '<span class="rp-cited">' + rpEsc(rpSay("Cited in")) + " " + s.cited.map(n => '<button type="button" class="rp-fn" data-jump-fn="' + n + '">' + n + "</button>").join("") + "</span>" : "";
  return '<li class="rp-src"' + (s.key ? ' id="src-' + rpEsc(s.key) + '"' : "") + ">" + trustChip(s.trust) +
    '<div class="rp-src-main"><div class="rp-src-title">' + rpEsc(s.doc || s.id || "") + "</div>" +
    '<div class="rp-src-meta">' + meta + "</div>" +
    '<div class="rp-src-actions">' + (url ? '<a class="btn" href="' + rpEsc(url) + '" target="_blank" rel="noopener">' + rpEsc(rpSay("Open source ↗")) + "</a>" : "") +
    (also ? '<span class="rp-also">' + rpEsc(rpSay("More documents")) + ": " + also + "</span>" : "") + cited + "</div></div></li>";
}

/* ---- the popover: one at a time, placed by hand so it never leaves the window */
let rpPop = null, rpPopFrom = null;

function closePop() {
  if (rpPop) rpPop.remove();
  if (rpPopFrom) rpPopFrom.setAttribute("aria-expanded", "false");
  rpPop = rpPopFrom = null;
}

function openPop(from, html) {
  closePop();
  const el = document.createElement("div");
  el.className = "rp-pop";
  el.setAttribute("role", "dialog");
  el.innerHTML = html;
  document.body.appendChild(el);
  const r = from.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
  const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
  let top = r.bottom + 8;
  if (top + h > window.innerHeight - 8 && r.top - h - 8 > 8) top = r.top - h - 8;
  el.style.left = left + "px";
  el.style.top = Math.max(8, top) + "px";
  from.setAttribute("aria-expanded", "true");
  rpPop = el; rpPopFrom = from;
}

function footnoteCard(p, id) {
  const ctx = reportContext(p);
  const c = ctx.citations[id];
  if (!c) return "";
  const s = ctx.sources[c.source] || {};
  const url = rpUrl(s.url);
  const title = s.doc || c.source || "";
  return '<div class="rp-pop-label">' + rpEsc(rpSay("Original quote")) + "</div>" +
    '<blockquote class="rp-pop-quote">' + rpEsc(c.quote || "") + "</blockquote>" +
    (c.where ? '<div class="rp-pop-where">' + rpEsc(c.where) + "</div>" : "") +
    '<div class="rp-pop-src">' + trustChip(s.trust) + "<span>" + rpEsc([title, s.date].filter(Boolean).join(" · ")) + "</span></div>" +
    '<div class="rp-pop-actions">' + (url ? '<a class="btn" href="' + rpEsc(url) + '" target="_blank" rel="noopener">' + rpEsc(rpSay("Open source ↗")) + "</a>" : "") +
    (s.key ? '<button type="button" class="btn" data-show-src="' + rpEsc(s.key) + '">' + rpEsc(rpSay("Show in sources")) + "</button>" : "") + "</div>";
}

function termCard(p, key) {
  const def = (p.glossary || {})[key];
  return def ? '<div class="rp-pop-label">' + rpEsc(rpSay("Definition")) + "</div><div class=\"rp-pop-term\">" + rpEsc(def) + "</div>" : "";
}

/* Scroll to an element of the open company view and flash it. */
function rpReveal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ behavior: typeof reducedMotion !== "undefined" && reducedMotion ? "auto" : "smooth", block: "center" });
  el.classList.add("rp-flash");
  setTimeout(() => el.classList.remove("rp-flash"), 1200);
}

if (typeof document !== "undefined" && document.getElementById("panel-company")) {
  $("panel-company").addEventListener("click", (e) => {
    const fn = e.target.closest(".rp-fn[data-fn]");
    const term = e.target.closest(".rp-term");
    if (fn || term) {
      const btn = fn || term;
      if (rpPopFrom === btn) return closePop();
      const html = fn ? footnoteCard(PROFILE, fn.dataset.fn) : termCard(PROFILE, term.dataset.term);
      if (html) openPop(btn, html);
    }
  });
  /* Everything else is on document: the popover lives on <body>, outside the panel. */
  document.addEventListener("click", (e) => {
    if (rpPop && !e.target.closest(".rp-pop, .rp-fn, .rp-term")) closePop();
    const show = e.target.closest("[data-show-src]");
    if (show) {
      closePop();
      setCompanyTab("sources");
      rpReveal("src-" + show.dataset.showSrc);
    }
    const jump = e.target.closest("[data-jump-fn]");
    if (jump && PROFILE && PROFILE.report) {
      const numbers = numberCitations(PROFILE.report, PROFILE.citations);
      const id = Object.keys(numbers).find(i => numbers[i] === Number(jump.dataset.jumpFn));
      setCompanyTab("report");
      if (id) rpReveal("fn-ref-" + id);
    }
    const go = e.target.closest("[data-goto]");
    if (go) { e.preventDefault(); rpReveal(go.dataset.goto); }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePop(); });
  window.addEventListener("scroll", closePop, { passive: true });
  window.addEventListener("resize", closePop);
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { chartOverrides, alsoUrls, reportTexts, numberCitations, readingMinutes, sourceKind, sourceGroups, markText, rpUrl, rpEsc };
}
