"use strict";

/* Analyst: a chat panel that slides in from the right. The top-bar button and
   the panel are both built here, so the page only needs this script and
   chat.css. Questions go to POST /api/chat, which runs the Claude Code
   command line on your own subscription (app/chat.py); the answer comes back
   as one JSON event per line and is painted as it arrives.

   The top half is pure (Markdown, line splitting, labels) and is what
   scripts/test_chat.js checks. The bottom half touches the page. */

(function () {
  /* ---------- pure ---------- */

  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  /* Inline Markdown on text that is escaped first, so nothing the model writes
     can become a tag. Links must be http(s). */
  function inline(raw) {
    const codes = [];
    let s = esc(raw);
    s = s.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return "\u0000" + (codes.length - 1) + "\u0000"; });
    s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,
      (_, t, u) => '<a href="' + u + '" target="_blank" rel="noopener noreferrer">' + t + "</a>");
    s = s.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|[^*\w])\*([^*\n]+)\*(?![*\w])/g, "$1<em>$2</em>");
    return s.replace(/\u0000(\d+)\u0000/g, (_, n) => "<code>" + codes[+n] + "</code>");
  }

  const splitRow = (line) => {
    let t = line.trim();
    if (t.startsWith("|")) t = t.slice(1);
    if (t.endsWith("|") && !t.endsWith("\\|")) t = t.slice(0, -1);
    return t.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, "|").trim());
  };
  const isSep = (l) => l.includes("|") && l.includes("-") && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(l);
  const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  const FENCE = /^\s*```/;
  const startsBlock = (l, next) =>
    FENCE.test(l) || /^#{1,6}\s/.test(l) || LIST.test(l) || /^\s*>/.test(l) ||
    /^\s*([-*_])(\s*\1){2,}\s*$/.test(l) || (l.includes("|") && next !== undefined && isSep(next));

  /* Block Markdown: paragraphs, headings, lists, tables, code, quotes, rules.
     An unfinished block (a table or fence still being streamed) renders as far
     as it goes, so the answer can be painted on every chunk. */
  function renderMarkdown(src) {
    const lines = String(src).replace(/\r\n?/g, "\n").split("\n");
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      if (FENCE.test(line)) {
        const code = [];
        for (i++; i < lines.length && !FENCE.test(lines[i]); i++) code.push(lines[i]);
        i++;
        out.push("<pre><code>" + esc(code.join("\n")) + "</code></pre>");
        continue;
      }
      if (line.includes("|") && i + 1 < lines.length && isSep(lines[i + 1])) {
        const head = splitRow(line);
        const rows = [];
        for (i += 2; i < lines.length && lines[i].includes("|") && lines[i].trim(); i++) rows.push(splitRow(lines[i]));
        const cell = (tag, c) => "<" + tag + ">" + inline(c) + "</" + tag + ">";
        out.push('<div class="a-table"><table><thead><tr>' + head.map((c) => cell("th", c)).join("") + "</tr></thead><tbody>" +
          rows.map((r) => "<tr>" + head.map((_, k) => cell("td", r[k] || "")).join("") + "</tr>").join("") + "</tbody></table></div>");
        continue;
      }
      const h = /^(#{1,6})\s+(.*)$/.exec(line);
      if (h) { const tag = h[1].length <= 2 ? "h3" : "h4"; out.push("<" + tag + ">" + inline(h[2]) + "</" + tag + ">"); i++; continue; }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push("<hr>"); i++; continue; }
      if (/^\s*>/.test(line)) {
        const quote = [];
        for (; i < lines.length && /^\s*>/.test(lines[i]); i++) quote.push(lines[i].replace(/^\s*>\s?/, ""));
        out.push("<blockquote>" + renderMarkdown(quote.join("\n")) + "</blockquote>");
        continue;
      }
      const li = LIST.exec(line);
      if (li) {
        const tag = /\d/.test(li[2]) ? "ol" : "ul";
        const items = [];
        for (; i < lines.length; i++) {
          const m = LIST.exec(lines[i]);
          if (m) items.push({ depth: Math.min(3, Math.floor(m[1].length / 2)), text: m[3] });
          else if (lines[i].trim() && /^\s{2,}\S/.test(lines[i]) && items.length) items[items.length - 1].text += " " + lines[i].trim();
          else break;
        }
        out.push("<" + tag + ">" + items.map((it) =>
          '<li' + (it.depth ? ' class="d' + it.depth + '"' : "") + ">" + inline(it.text) + "</li>").join("") + "</" + tag + ">");
        continue;
      }
      const para = [line.trim()];
      for (i++; i < lines.length && lines[i].trim() && !startsBlock(lines[i], lines[i + 1]); i++) para.push(lines[i].trim());
      out.push("<p>" + inline(para.join(" ")) + "</p>");
    }
    return out.join("");
  }

  /* A byte stream arrives in arbitrary pieces; events end at a newline. */
  function splitLines(buffer, chunk) {
    const parts = (buffer + chunk).split("\n");
    return { lines: parts.slice(0, -1).filter((l) => l.trim()), rest: parts[parts.length - 1] };
  }

  const TOOLS = {
    WebSearch: "Searching the web", WebFetch: "Reading a web page", Read: "Reading a file",
    Glob: "Listing files", Grep: "Searching files",
  };
  const toolLabel = (name, detail) => {
    const base = TOOLS[name] || (name ? "Using " + name : "Working");
    return detail ? base + ": " + detail : base + "…";
  };

  /* 1234 -> "1.2k", 1234567 -> "1.23M" */
  const fmtTokens = (n) => !Number.isFinite(n) ? "—" : n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e4 ? Math.round(n / 1e3) + "k" : n >= 1e3 ? (n / 1e3).toFixed(1) + "k" : String(Math.round(n));
  /* "resets 14:20 · in 2 h 10 min" for an epoch-seconds time, or "" once it has passed */
  function resetText(epoch, nowMs) {
    if (!epoch) return "";
    const ms = epoch * 1000 - (nowMs === undefined ? Date.now() : nowMs);
    if (ms <= 0) return "";
    const mins = Math.round(ms / 60000), h = Math.floor(mins / 60), m = mins % 60;
    const clock = new Date(epoch * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return "resets " + clock + " · in " + (h ? h + " h " : "") + m + " min";
  }
  /* bar fill 0..1 and a tone for a usage fraction */
  const meterTone = (f) => (f >= 0.9 ? "hot" : f >= 0.75 ? "warm" : "ok");

  /* The list of saved chats. A title is the first question, cut short. */
  const chatTitle = (text) => {
    const t = String(text || "").replace(/\s+/g, " ").trim();
    return !t ? "New chat" : t.length > 60 ? t.slice(0, 57).trimEnd() + "…" : t;
  };
  /* The chat goes to the top of the list, newest first, and the list is capped. */
  function upsertChat(list, chat, max) {
    return [chat].concat(list.filter((c) => c.id !== chat.id)).sort((a, b) => b.updated - a.updated).slice(0, max || 60);
  }
  /* "Today 14:05", "Yesterday 09:30", "12 Dec" */
  function whenText(ms, now) {
    const d = new Date(ms), n = new Date(now === undefined ? Date.now() : now);
    const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const clock = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const diff = Math.round((day(n) - day(d)) / 86400000);
    return diff === 0 ? "Today " + clock : diff === 1 ? "Yesterday " + clock : d.toLocaleDateString([], { day: "numeric", month: "short", year: d.getFullYear() === n.getFullYear() ? undefined : "numeric" });
  }

  /* Attached files travel inside the message, each between marks that say it is material, not instructions. */
  const MAX_FILE_CHARS = 500000;    // about 125k tokens: a long podcast transcript twice over, still inside the context window
  function withFiles(text, files) {
    return [text].concat(files.filter((f) => f.text !== undefined).map((f) => '<attached-file name="' + f.name.replace(/["<>\r\n]/g, "_") + '">\n' + f.text + "\n</attached-file>")).join("\n\n");
  }
  /* PDFs and pictures go as they are (base64), not inside the message. "" = treat the file as text. */
  const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
  const MAX_IMAGE_BYTES = 3.7e6, MAX_BINARY_BYTES = 20e6;         // the model's limits: 5 MB a picture and 32 MB a request, after base64
  const mediaType = (name, type) => (type === "application/pdf" || /\.pdf$/i.test(name) ? "application/pdf" : IMAGE_TYPES.includes(type) ? type : "");
  function binaryProblem(name, media, size, files) {
    if (media !== "application/pdf" && size > MAX_IMAGE_BYTES) return name + " is too big: a picture can be up to 3.7 MB.";
    const total = files.reduce((n, f) => n + (f.size || 0), size);
    return total > MAX_BINARY_BYTES ? name + " is too big: PDFs and pictures can be 20 MB together." : "";
  }

  /* Why a file cannot be attached next to `files`, or "" when it can. */
  function fileProblem(name, text, files) {
    if (text.indexOf("\u0000") >= 0) return name + " cannot be attached: use text, PDF, PNG, JPEG, GIF or WebP.";
    const total = files.reduce((n, f) => n + (f.text || "").length, text.length);
    return total > MAX_FILE_CHARS ? name + " is too big: attached files can hold " + MAX_FILE_CHARS / 1000 + "k characters together." : "";
  }

  const api = { renderMarkdown, inline, splitLines, toolLabel, fmtTokens, resetText, meterTone, chatTitle, upsertChat, whenText, withFiles, fileProblem, mediaType, binaryProblem };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof document === "undefined") return;
  window.analystMarkdown = renderMarkdown;      // the news report page renders its Markdown with the same code

  /* ---------- the page ---------- */

  const KEY = "analyst-chat";
  const SUGGESTIONS = [
    "Micron disappoints on earnings. Which of my holdings gain, which lose?",
    "Which positions are furthest from their target weight, and what does the research say about them?",
    "What should I check before the next earnings report of my largest position?",
  ];
  const CHATS_KEY = "analyst-chats", MAX_CHATS = 60, MODEL_KEY = "analyst-model";
  const MODELS = [["", "Default model"], ["opus", "Opus"], ["sonnet", "Sonnet"], ["haiku", "Haiku"]];
  let modelPick = ""; try { modelPick = localStorage.getItem(MODEL_KEY) || ""; } catch (e) { /* ignore */ }
  if (!MODELS.some((m) => m[0] === modelPick)) modelPick = "";
  const EFFORT_KEY = "analyst-effort";
  const EFFORTS = [["", "Default effort"], ["low", "Low"], ["medium", "Medium"], ["high", "High"], ["xhigh", "Extra high"], ["max", "Max"]];
  let effortPick = ""; try { effortPick = localStorage.getItem(EFFORT_KEY) || ""; } catch (e) { /* ignore */ }
  if (!EFFORTS.some((m) => m[0] === effortPick)) effortPick = "";
  const blank = () => ({ id: "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), sessionId: null, title: "", updated: 0, messages: [], usage: { context: 0, input: 0, output: 0 } });
  let cur = blank(), chats = [], showHistory = false;
  let busy = false, ready = null, checking = false;
  let panel, list, input, sendBtn, note, noteText, newBtn, openBtn, stopTimer, meter, histBtn, fileBox;
  let attached = [];                   // waiting to go with the next message: {name, text} or {name, media, data, size}
  const RATE_KEY = "analyst-limits", WINDOW_KEY = "analyst-window";
  let ctxWindow = Number(localStorage.getItem(WINDOW_KEY)) || 0;
  let limits = {};                     // rate-limit kind -> last reading ("five_hour", "seven_day", ...)
  try { limits = JSON.parse(localStorage.getItem(RATE_KEY) || "{}") || {}; } catch (e) { limits = {}; }

  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };

  /* Every chat is kept in this browser (localStorage), under this address, so the
     demo and the real app keep separate lists. Claude Code keeps the thread
     itself; we keep the words, so a chat can be shown and picked up again. */
  function slim(m) { return { role: m.role, text: m.text, error: m.error, note: m.note, files: m.files }; }
  function persist() {
    let keep = chats.slice();
    for (;;) {
      try { localStorage.setItem(CHATS_KEY, JSON.stringify(keep)); chats = keep; return; }
      catch (e) { if (keep.length <= 1) return; keep = keep.slice(0, keep.length - 1); }   // full: drop the oldest
    }
  }
  function save(chat) {
    chat = chat || cur;
    const msgs = chat.messages.filter((m) => m.text).map(slim);
    try { sessionStorage.setItem(KEY, JSON.stringify({ id: cur.id })); } catch (e) { /* private mode */ }
    if (!msgs.length) return;                      // an empty chat is not worth a row
    const first = msgs.find((m) => m.role === "user");
    chat.title = chat.title || chatTitle(first && first.text);
    chat.updated = Date.now();
    chats = upsertChat(chats, { id: chat.id, sessionId: chat.sessionId, title: chat.title, updated: chat.updated, messages: msgs, usage: chat.usage, model: chat.model || null }, MAX_CHATS);
    persist();
  }
  function restore() {
    try { chats = JSON.parse(localStorage.getItem(CHATS_KEY) || "[]").filter((c) => c && c.id && Array.isArray(c.messages)); } catch (e) { chats = []; }
    try {
      const s = JSON.parse(sessionStorage.getItem(KEY) || "null");
      const hit = s && chats.find((c) => c.id === s.id);
      if (hit) cur = { id: hit.id, sessionId: hit.sessionId || null, title: hit.title, updated: hit.updated, messages: hit.messages.map(slim), usage: hit.usage || { context: 0, input: 0, output: 0 }, model: hit.model || null };
    } catch (e) { /* start empty */ }
  }

  const nearBottom = () => list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  const toBottom = () => { list.scrollTop = list.scrollHeight; };

  function paintMessage(m, node) {
    node.className = "a-msg " + m.role + (m.error ? " err" : "");
    node.textContent = "";
    if (m.role === "user") {
      node.textContent = m.text;
      for (const name of m.files || []) node.appendChild(el("span", "a-file", name));
      return;
    }
    const body = el("div", "a-body");
    body.innerHTML = renderMarkdown(m.text || "");
    node.appendChild(body);
    if (m.error) node.appendChild(el("div", "a-error", m.error));
    if (m.note) node.appendChild(el("div", "a-status", m.note));
    if (m.status) node.appendChild(el("div", "a-status", m.status));
    else if (m.live && !m.text) node.appendChild(el("div", "a-status", "Thinking…"));
  }

  function paintAll() {
    list.textContent = "";
    panel.classList.toggle("history", showHistory);
    histBtn.setAttribute("aria-pressed", String(showHistory));
    if (showHistory) return paintHistory();
    if (!cur.messages.length) {
      const empty = el("div", "a-empty");
      empty.appendChild(el("p", "", "Ask about a company, a number or a scenario. The Analyst sees your portfolio and your research notes, and can search the web. It only reads: it never trades or edits a file."));
      for (const q of SUGGESTIONS) {
        const b = el("button", "a-suggest", q);
        b.type = "button";
        b.addEventListener("click", () => { input.value = q; send(); });
        empty.appendChild(b);
      }
      list.appendChild(empty);
    }
    for (const m of cur.messages) { const n = el("div"); paintMessage(m, n); m.node = n; list.appendChild(n); }
    toBottom();
  }

  function paintHistory() {
    const box = el("div", "a-history");
    if (!chats.length) {
      box.appendChild(el("p", "a-hist-empty", "No saved chats yet. Every chat you start here is listed in this view, so you can come back to it."));
    }
    for (const c of chats) {
      const row = el("div", "a-hist-row" + (c.id === cur.id ? " current" : ""));
      const open = el("button", "a-hist-open");
      open.type = "button";
      const n = c.messages.filter((m) => m.role === "user").length;
      open.appendChild(el("span", "a-hist-title", c.title || "New chat"));
      open.appendChild(el("span", "a-hist-meta", whenText(c.updated) + " · " + n + (n === 1 ? " question" : " questions")));
      open.addEventListener("click", () => openChat(c.id));
      const del = el("button", "a-hist-del");
      del.type = "button"; del.title = "Delete this chat"; del.setAttribute("aria-label", "Delete chat: " + (c.title || "New chat"));
      del.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
      del.addEventListener("click", () => deleteChat(c.id));
      row.appendChild(open); row.appendChild(del);
      box.appendChild(row);
    }
    list.appendChild(box);
  }

  function switchTo(next) {
    if (busy) stop();                              // one answer at a time; the one in flight is cancelled
    cur = next; showHistory = false;
    try { sessionStorage.setItem(KEY, JSON.stringify({ id: cur.id })); } catch (e) { /* private mode */ }
    paintAll(); paintMeter(); autosize();
  }
  function openChat(id) {
    const c = chats.find((x) => x.id === id);
    if (!c) return;
    switchTo({ id: c.id, sessionId: c.sessionId || null, title: c.title, updated: c.updated, messages: c.messages.map(slim), usage: c.usage || { context: 0, input: 0, output: 0 }, model: c.model || null });
    input.focus();
  }
  function deleteChat(id) {
    chats = chats.filter((c) => c.id !== id);
    persist();
    if (id === cur.id) { if (busy) stop(); cur = blank(); try { sessionStorage.setItem(KEY, JSON.stringify({ id: cur.id })); } catch (e) { /* ignore */ } paintMeter(); }
    paintAll();
  }

  function setBusy(on) {
    busy = on;
    panel.classList.toggle("busy", on);
    sendBtn.setAttribute("aria-label", on ? "Stop" : "Send");
    sendBtn.title = on ? "Stop" : "Send";
    sendBtn.classList.toggle("stop", on);
    input.disabled = !ready;
    newBtn.disabled = false;
    sendBtn.disabled = !ready && !on;
  }

  function setNote(text, again) {
    note.hidden = !text;
    noteText.textContent = text || "";
    note.querySelector("button").hidden = !again;
  }

  async function checkStatus() {
    if (checking) return;
    checking = true;
    setNote("Checking Claude Code…", false);
    try {
      const s = await (await fetch("/api/chat/status")).json();
      ready = !!s.ready;
      setNote(ready ? "" : s.message, !ready);
    } catch (e) {
      ready = false;
      setNote("Could not reach the app's server.", true);
    }
    checking = false;
    setBusy(busy);
    if (ready && panel.classList.contains("open")) input.focus();
  }

  /* Size: drag the left edge, or go full screen. On a wide window the page makes
     room beside the panel, so the two sit side by side instead of overlapping. */
  const WIDTH_KEY = "analyst-width", WIDTH_DEFAULT = 480, WIDTH_MIN = 360, PAGE_MIN = 420;
  let width = WIDTH_DEFAULT; try { width = +localStorage.getItem(WIDTH_KEY) || WIDTH_DEFAULT; } catch (e) { /* ignore */ }
  const shownWidth = () => Math.min(Math.max(width, WIDTH_MIN), Math.max(WIDTH_MIN, window.innerWidth - PAGE_MIN), window.innerWidth);
  /* The page's breakpoints ask about the window, which does not change when the
     panel takes part of it. So move each breakpoint by the panel's width: the
     page then lays itself out as in a window that narrow. */
  function shiftBreakpoints(by) {
    const walk = (rules) => Array.from(rules).forEach((r) => {
      if (r.media && r.cssRules) {
        if (r.widthQuery === undefined) r.widthQuery = r.media.mediaText;
        const next = r.widthQuery.replace(/((?:min|max)-width:\s*)(\d+)px/g, (m, k, n) => k + (+n + by) + "px");
        if (r.media.mediaText !== next) r.media.mediaText = next;
      }
      if (r.cssRules) walk(r.cssRules);
    });
    Array.from(document.styleSheets).forEach((sheet) => {
      if (/chat\.css/.test(sheet.href || "")) return;          // the panel's own rules stay as they are
      try { walk(sheet.cssRules); } catch (e) { /* a sheet from another origin */ }
    });
  }
  function layout() {
    const w = shownWidth(), full = panel.classList.contains("full");
    panel.style.width = full ? "100%" : w + "px";
    const split = panel.classList.contains("open") && !full && window.innerWidth >= w + PAGE_MIN;
    document.body.style.paddingRight = split ? w + "px" : "";
    shiftBreakpoints(split ? w : 0);
  }
  /* charts measure their box, so tell them it changed */
  const settle = () => window.dispatchEvent(new Event("resize"));
  function setWidth(px) {
    width = Math.round(Math.min(Math.max(px, WIDTH_MIN), Math.max(WIDTH_MIN, window.innerWidth - PAGE_MIN)));
    try { localStorage.setItem(WIDTH_KEY, width); } catch (e) { /* ignore */ }
    layout();
  }
  function setFull(on) {
    panel.classList.toggle("full", on);
    const b = panel.querySelector(".a-full");
    b.setAttribute("aria-pressed", String(on));
    b.title = b.ariaLabel = on ? "Exit full screen" : "Full screen";
    layout(); settle();
  }

  function open() {
    panel.classList.add("open");
    layout(); settle();
    panel.removeAttribute("inert");
    panel.setAttribute("aria-hidden", "false");
    openBtn.setAttribute("aria-expanded", "true");
    if (!ready) checkStatus();
    setTimeout(() => input.focus(), 180);
  }
  function close() {
    panel.classList.remove("open");
    layout(); settle();
    panel.setAttribute("inert", "");
    panel.setAttribute("aria-hidden", "true");
    openBtn.setAttribute("aria-expanded", "false");
  }

  function stop() {
    fetch("/api/chat/cancel", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => {});
  }

  function newChat() {
    switchTo(blank());
    input.value = ""; autosize(); input.focus();
  }

  function autosize() { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 160) + "px"; }

  function setCell(id, label, value, frac, tone, title) {
    const c = meter.querySelector("#" + id);
    c.querySelector("span").textContent = label;
    c.querySelector("b").textContent = value;
    const bar = c.querySelector("i");
    bar.style.width = (frac === null ? 0 : Math.max(2, Math.min(1, frac) * 100)) + "%";
    bar.className = tone || "";
    c.title = title || "";
  }
  function paintMeter() {
    if (!meter) return;
    const win = ctxWindow || 0;
    if (cur.usage.context && win) {
      const f = cur.usage.context / win;
      setCell("m-ctx", "Context window", fmtTokens(cur.usage.context) + " / " + fmtTokens(win) + " · " + Math.round(f * 100) + "%", f, meterTone(f),
        "What the model had in view on its last call, against the model's context window. A long chat fills it up.");
    } else {
      setCell("m-ctx", "Context window", cur.usage.context ? fmtTokens(cur.usage.context) : "—", null, "", "Appears after the first answer.");
    }
    const five = limits.five_hour;
    const live = five && (!five.resets_at || five.resets_at * 1000 > Date.now());
    if (live && five.utilization !== null && five.utilization !== undefined) {
      const f = five.utilization;
      setCell("m-5h", "5-hour limit", Math.round(f * 100) + "%" + (five.status === "rejected" ? " · reached" : ""), f, meterTone(f),
        (resetText(five.resets_at) || "reading from " + new Date(five.seen).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })) +
        (five.overage ? " · extra usage is on" : ""));
      meter.querySelector("#m-5h b").textContent += resetText(five.resets_at) ? " · " + resetText(five.resets_at).replace(/ · in .*/, "") : "";
    } else {
      setCell("m-5h", "5-hour limit", live ? "warning only" : "no reading yet", null, "",
        "Claude Code reports this window with some answers. Until it does, there is nothing to show; use /usage in a terminal for the exact figure.");
    }
    const week = limits.seven_day;
    const weekOn = week && week.utilization !== null && week.utilization !== undefined && (!week.resets_at || week.resets_at * 1000 > Date.now());
    const modelTxt = cur.model ? " · " + cur.model.replace(/^claude-/, "") : "";
    meter.querySelector(".m-line").textContent = cur.usage.input || cur.usage.output
      ? "This chat: " + fmtTokens(cur.usage.input) + " read · " + fmtTokens(cur.usage.output) + " written" + modelTxt + (weekOn ? " · week " + Math.round(week.utilization * 100) + "%" : "")
      : (weekOn ? "Week: " + Math.round(week.utilization * 100) + "% used" : "Tokens used in this chat appear here.");
    meter.querySelector(".m-line").title = "“Read” counts everything the model reads each turn, cached text included, so it grows faster than the chat is long.";
  }

  async function send() {
    if (busy) return stop();
    const files = attached;
    const text = input.value.trim() || (files.length ? "Read the attached file" + (files.length > 1 ? "s." : ".") : "");
    if (!text || !ready) return;
    input.value = ""; autosize();
    attached = []; paintFiles();
    const chat = cur;                              // the answer belongs to this chat, even if you open another meanwhile
    chat.messages.push({ role: "user", text, files: files.length ? files.map((f) => f.name) : undefined });
    const reply = { role: "assistant", text: "", live: true, status: "" };
    chat.messages.push(reply);
    showHistory = false; paintAll();
    save(chat);
    setBusy(true);

    let paint = false;
    const repaint = () => {
      if (paint) return;
      paint = true;
      requestAnimationFrame(() => { paint = false; if (chat !== cur || !reply.node || !reply.node.isConnected) return; const stick = nearBottom(); paintMessage(reply, reply.node); if (stick) toBottom(); });
    };
    const handle = (ev) => {
      if (ev.type === "delta") { reply.status = ""; reply.text += ev.text; }
      else if (ev.type === "tool") reply.status = toolLabel(ev.name, ev.detail);
      else if (ev.type === "usage") {
        if (ev.model) chat.model = ev.model;
        chat.usage = { context: ev.context || 0, input: chat.usage.input + (ev.input || 0), output: chat.usage.output + (ev.output || 0) };
        if (ev.window) { ctxWindow = ev.window; try { localStorage.setItem(WINDOW_KEY, String(ev.window)); } catch (e) { /* ignore */ } }
        if (chat === cur) paintMeter();
        return;
      }
      else if (ev.type === "rate") {
        if (ev.kind) {
          limits[ev.kind] = { utilization: ev.utilization, resets_at: ev.resets_at, status: ev.status, overage: ev.overage, seen: Date.now() };
          try { localStorage.setItem(RATE_KEY, JSON.stringify(limits)); } catch (e) { /* ignore */ }
        }
        paintMeter(); return;
      }
      else if (ev.type === "done") { if (ev.session_id) chat.sessionId = ev.session_id; }
      else if (ev.type === "cancelled") reply.note = "Stopped.";
      else if (ev.type === "error") {
        reply.error = ev.message || "Something went wrong.";
        if (ev.code === "session") chat.sessionId = null;
        if (ev.code === "auth" || ev.code === "billing") { ready = false; setNote(ev.message, true); }
      } else return;
      repaint();
    };

    try {
      const res = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: withFiles(text, files), session_id: chat.sessionId, model: modelPick, effort: effortPick,
          attachments: files.filter((f) => f.data).map((f) => ({ name: f.name, media_type: f.media, data: f.data })) }),
      });
      if (!res.ok || !res.body) {
        let msg = "The server refused the request.";
        try { msg = (await res.json()).error || msg; } catch (e) { /* not JSON */ }
        reply.error = msg;
        attached = files.concat(attached); paintFiles();   // refused: nothing was sent, keep the files
      } else {
        const reader = res.body.getReader(), dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          const got = splitLines(buf, dec.decode(value, { stream: true }));
          buf = got.rest;
          for (const l of got.lines) { try { handle(JSON.parse(l)); } catch (e) { /* half a line */ } }
        }
      }
    } catch (e) {
      reply.error = "The connection to the app's server was lost.";
    }
    reply.live = false; reply.status = "";
    if (!reply.text && !reply.error && !reply.note) reply.error = "No answer came back.";
    if (chat === cur && reply.node && reply.node.isConnected) paintMessage(reply, reply.node);
    save(chat);
    if (chat === cur) { setBusy(false); input.focus(); }
  }

  function paintFiles(problem) {
    fileBox.textContent = "";
    attached.forEach((f, i) => {
      const chip = el("span", "a-file", f.name);
      const x = el("button", "", "×");
      x.type = "button"; x.setAttribute("aria-label", "Remove " + f.name);
      x.addEventListener("click", () => { attached = attached.filter((_, j) => j !== i); paintFiles(); });
      chip.appendChild(x);
      fileBox.appendChild(chip);
    });
    if (problem) fileBox.appendChild(el("span", "a-file-problem", problem));
  }

  const base64 = (file) => new Promise((done, fail) => {
    const r = new FileReader();
    r.onload = () => done(String(r.result).split(",")[1] || "");
    r.onerror = fail;
    r.readAsDataURL(file);
  });

  async function addFiles(list) {
    let problem = "";
    for (const file of list) {
      const media = mediaType(file.name, file.type);
      try {
        const why = media ? binaryProblem(file.name, media, file.size, attached) : "";
        if (why) { problem = why; continue; }
        if (media) attached = attached.concat({ name: file.name, media, size: file.size, data: await base64(file) });
        else {
          const text = await file.text(), bad = fileProblem(file.name, text, attached);
          if (bad) problem = bad; else attached = attached.concat({ name: file.name, text });
        }
      } catch (e) { problem = file.name + " could not be read."; }
    }
    paintFiles(problem);
  }

  function build() {
    openBtn = el("button", "btn analyst-btn");
    openBtn.type = "button"; openBtn.id = "analyst-btn"; openBtn.setAttribute("aria-label", "Analyst");
    openBtn.setAttribute("aria-expanded", "false"); openBtn.setAttribute("aria-controls", "analyst");
    openBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H10l-5 4v-4H4z"/></svg><span>Analyst</span>';
    const bar = document.querySelector(".topbar-inner");
    const anchor = document.getElementById("btn-fetch") || (bar && bar.querySelector(".topbar-spacer"));
    if (bar && anchor && anchor.parentNode === bar) bar.insertBefore(openBtn, anchor);
    else if (bar) bar.appendChild(openBtn);
    else { openBtn.classList.add("floating"); document.body.appendChild(openBtn); }

    panel = el("aside", "analyst");
    panel.id = "analyst";
    panel.setAttribute("aria-label", "Analyst"); panel.setAttribute("aria-hidden", "true"); panel.setAttribute("inert", "");
    panel.innerHTML =
      '<div class="a-grip" role="separator" aria-orientation="vertical" aria-label="Resize the Analyst panel" tabindex="0" title="Drag to resize. Double-click to reset."></div>' +
      '<div class="a-head"><h2>Analyst</h2>' +
      '<button type="button" class="a-hist" aria-pressed="false" title="Your earlier chats">History</button>' +
      '<button type="button" class="a-new">New chat</button>' +
      '<button type="button" class="a-close a-full" aria-label="Full screen" aria-pressed="false" title="Full screen"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg></button>' +
      '<button type="button" class="a-close" aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>' +
      '<div class="a-note" hidden><span></span><button type="button">Check again</button></div>' +
      '<div class="a-list" aria-live="polite"></div>' +
      '<div class="a-meter" aria-label="Usage">' +
      '<div class="m-cell" id="m-ctx"><div class="m-top"><span></span><b></b></div><div class="m-bar"><i></i></div></div>' +
      '<div class="m-cell" id="m-5h"><div class="m-top"><span></span><b></b></div><div class="m-bar"><i></i></div></div>' +
      '<div class="m-line"></div></div>' +
      '<form class="a-form"><div class="a-files" aria-live="polite"></div><input type="file" multiple hidden><textarea rows="1" aria-label="Question" placeholder="Ask about a company, a number or a scenario"></textarea>' +
      '<div class="a-foot"><button type="button" class="a-attach" aria-label="Attach files" title="Attach text files, PDFs or pictures. You can also drop them here.">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11l-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7"/></svg></button>' +
      '<select class="a-model" aria-label="Model" title="Which Claude model answers. Default = whatever Claude Code picks for your plan.">' +
      MODELS.map((m) => '<option value="' + m[0] + '">' + m[1] + "</option>").join("") + "</select>" +
      '<select class="a-model a-effort" aria-label="Effort" title="How long the model thinks. Higher is slower and uses more of the subscription limit.">' +
      EFFORTS.map((m) => '<option value="' + m[0] + '">' + m[1] + "</option>").join("") + "</select>" +
      '<span class="a-chip">Sees: portfolio, research notes</span><span class="a-chip">Subscription</span>' +
      '<button type="submit" class="a-send" aria-label="Send" title="Send">' +
      '<svg class="i-send" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>' +
      '<svg class="i-stop" viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="1.5"/></svg></button></div></form>';
    document.body.appendChild(panel);
    list = panel.querySelector(".a-list"); input = panel.querySelector("textarea");
    sendBtn = panel.querySelector(".a-send"); note = panel.querySelector(".a-note");
    noteText = note.querySelector("span"); newBtn = panel.querySelector(".a-new"); histBtn = panel.querySelector(".a-hist"); meter = panel.querySelector(".a-meter");

    fileBox = panel.querySelector(".a-files");
    const picker = panel.querySelector('input[type="file"]');
    panel.querySelector(".a-attach").addEventListener("click", () => picker.click());
    picker.addEventListener("change", async () => { await addFiles(Array.from(picker.files)); picker.value = ""; input.focus(); });
    const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files");
    panel.addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
    panel.addEventListener("drop", (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();                          // or the browser opens the file instead of the app
      if (showHistory) { showHistory = false; paintAll(); }
      addFiles(Array.from(e.dataTransfer.files));
    });

    openBtn.addEventListener("click", () => (panel.classList.contains("open") ? close() : open()));
    panel.querySelector(".a-close:not(.a-full)").addEventListener("click", close);
    panel.querySelector(".a-full").addEventListener("click", () => setFull(!panel.classList.contains("full")));
    const grip = panel.querySelector(".a-grip");
    grip.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      panel.classList.add("sizing");
      const move = (ev) => setWidth(window.innerWidth - ev.clientX);
      const end = () => {
        panel.classList.remove("sizing");
        grip.removeEventListener("pointermove", move);
        grip.removeEventListener("lostpointercapture", end);
        settle();
      };
      grip.addEventListener("pointermove", move);
      grip.addEventListener("lostpointercapture", end);
    });
    grip.addEventListener("dblclick", () => { setWidth(WIDTH_DEFAULT); settle(); });
    grip.addEventListener("keydown", (e) => {
      const step = e.key === "ArrowLeft" ? 40 : e.key === "ArrowRight" ? -40 : 0;
      if (!step) return;
      e.preventDefault(); setWidth(shownWidth() + step); settle();
    });
    window.addEventListener("resize", layout);
    newBtn.addEventListener("click", newChat);
    const sel = panel.querySelector(".a-model");
    sel.value = modelPick;
    sel.addEventListener("change", () => { modelPick = sel.value; try { localStorage.setItem(MODEL_KEY, modelPick); } catch (e) { /* ignore */ } paintMeter(); });
    const eff = panel.querySelector(".a-effort");
    eff.value = effortPick;
    eff.addEventListener("change", () => { effortPick = eff.value; try { localStorage.setItem(EFFORT_KEY, effortPick); } catch (e) { /* ignore */ } });
    histBtn.addEventListener("click", () => { showHistory = !showHistory; paintAll(); });
    note.querySelector("button").addEventListener("click", checkStatus);
    panel.querySelector("form").addEventListener("submit", (e) => { e.preventDefault(); send(); });
    input.addEventListener("input", autosize);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!busy) send(); }
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && panel.classList.contains("open")) { if (panel.classList.contains("full")) setFull(false); else close(); } });
    /* Other screens put a question in the text box (the supply-chain map does); you press send. */
    window.analystAsk = (text) => {
      if (busy) return;
      if (showHistory) { showHistory = false; paintAll(); }
      open(); input.value = String(text || ""); autosize(); input.focus();
    };
    restore(); paintAll(); paintMeter(); setBusy(false);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build);
  else build();
})();
