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

  const api = { renderMarkdown, inline, splitLines, toolLabel, fmtTokens, resetText, meterTone };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof document === "undefined") return;

  /* ---------- the page ---------- */

  const KEY = "analyst-chat";
  const SUGGESTIONS = [
    "Micron disappoints on earnings. Which of my holdings gain, which lose?",
    "Which positions are furthest from their target weight, and what does the research say about them?",
    "What should I check before the next earnings report of my largest position?",
  ];
  let sessionId = null, messages = [], busy = false, ready = null, checking = false;
  let panel, list, input, sendBtn, note, noteText, newBtn, openBtn, stopTimer, meter;
  const RATE_KEY = "analyst-limits", WINDOW_KEY = "analyst-window";
  let usage = { context: 0, input: 0, output: 0 };
  let ctxWindow = Number(localStorage.getItem(WINDOW_KEY)) || 0;
  let limits = {};                     // rate-limit kind -> last reading ("five_hour", "seven_day", ...)
  try { limits = JSON.parse(localStorage.getItem(RATE_KEY) || "{}") || {}; } catch (e) { limits = {}; }

  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };

  function save() {
    try { sessionStorage.setItem(KEY, JSON.stringify({ sessionId, usage, messages: messages.filter((m) => m.text).map((m) => ({ role: m.role, text: m.text, error: m.error, note: m.note })) })); } catch (e) { /* private mode */ }
  }
  function restore() {
    try {
      const s = JSON.parse(sessionStorage.getItem(KEY) || "null");
      if (s && Array.isArray(s.messages)) { messages = s.messages; sessionId = s.sessionId || null; if (s.usage) usage = s.usage; }
    } catch (e) { /* start empty */ }
  }

  const nearBottom = () => list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  const toBottom = () => { list.scrollTop = list.scrollHeight; };

  function paintMessage(m, node) {
    node.className = "a-msg " + m.role + (m.error ? " err" : "");
    node.textContent = "";
    if (m.role === "user") { node.textContent = m.text; return; }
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
    if (!messages.length) {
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
    for (const m of messages) { const n = el("div"); paintMessage(m, n); m.node = n; list.appendChild(n); }
    toBottom();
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

  function open() {
    panel.classList.add("open");
    panel.removeAttribute("inert");
    panel.setAttribute("aria-hidden", "false");
    openBtn.setAttribute("aria-expanded", "true");
    if (!ready) checkStatus();
    setTimeout(() => input.focus(), 180);
  }
  function close() {
    panel.classList.remove("open");
    panel.setAttribute("inert", "");
    panel.setAttribute("aria-hidden", "true");
    openBtn.setAttribute("aria-expanded", "false");
  }

  function stop() {
    fetch("/api/chat/cancel", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => {});
  }

  function newChat() {
    if (busy) stop();
    messages = []; sessionId = null; usage = { context: 0, input: 0, output: 0 };
    save(); paintAll(); paintMeter(); input.value = ""; autosize(); input.focus();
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
    if (usage.context && win) {
      const f = usage.context / win;
      setCell("m-ctx", "Context window", fmtTokens(usage.context) + " / " + fmtTokens(win) + " · " + Math.round(f * 100) + "%", f, meterTone(f),
        "What the model had in view on its last call, against the model's context window. A long chat fills it up.");
    } else {
      setCell("m-ctx", "Context window", usage.context ? fmtTokens(usage.context) : "—", null, "", "Appears after the first answer.");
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
    meter.querySelector(".m-line").textContent = usage.input || usage.output
      ? "This chat: " + fmtTokens(usage.input) + " read · " + fmtTokens(usage.output) + " written" + (weekOn ? " · week " + Math.round(week.utilization * 100) + "%" : "")
      : (weekOn ? "Week: " + Math.round(week.utilization * 100) + "% used" : "Tokens used in this chat appear here.");
    meter.querySelector(".m-line").title = "“Read” counts everything the model reads each turn, cached text included, so it grows faster than the chat is long.";
  }

  async function send() {
    const text = input.value.trim();
    if (busy) return stop();
    if (!text || !ready) return;
    input.value = ""; autosize();
    messages.push({ role: "user", text });
    const reply = { role: "assistant", text: "", live: true, status: "" };
    messages.push(reply);
    paintAll();
    setBusy(true);

    let paint = false;
    const repaint = () => {
      if (paint) return;
      paint = true;
      requestAnimationFrame(() => { paint = false; const stick = nearBottom(); paintMessage(reply, reply.node); if (stick) toBottom(); });
    };
    const handle = (ev) => {
      if (ev.type === "delta") { reply.status = ""; reply.text += ev.text; }
      else if (ev.type === "tool") reply.status = toolLabel(ev.name, ev.detail);
      else if (ev.type === "usage") {
        usage = { context: ev.context || 0, input: usage.input + (ev.input || 0), output: usage.output + (ev.output || 0) };
        if (ev.window) { ctxWindow = ev.window; try { localStorage.setItem(WINDOW_KEY, String(ev.window)); } catch (e) { /* ignore */ } }
        paintMeter(); return;
      }
      else if (ev.type === "rate") {
        if (ev.kind) {
          limits[ev.kind] = { utilization: ev.utilization, resets_at: ev.resets_at, status: ev.status, overage: ev.overage, seen: Date.now() };
          try { localStorage.setItem(RATE_KEY, JSON.stringify(limits)); } catch (e) { /* ignore */ }
        }
        paintMeter(); return;
      }
      else if (ev.type === "done") { if (ev.session_id) sessionId = ev.session_id; }
      else if (ev.type === "cancelled") reply.note = "Stopped.";
      else if (ev.type === "error") {
        reply.error = ev.message || "Something went wrong.";
        if (ev.code === "session") sessionId = null;
        if (ev.code === "auth" || ev.code === "billing") { ready = false; setNote(ev.message, true); }
      } else return;
      repaint();
    };

    try {
      const res = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, session_id: sessionId }),
      });
      if (!res.ok || !res.body) {
        let msg = "The server refused the request.";
        try { msg = (await res.json()).error || msg; } catch (e) { /* not JSON */ }
        reply.error = msg;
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
    paintMessage(reply, reply.node);
    save();
    setBusy(false);
    input.focus();
  }

  function build() {
    openBtn = el("button", "btn analyst-btn");
    openBtn.type = "button"; openBtn.id = "analyst-btn";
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
      '<div class="a-head"><h2>Analyst</h2>' +
      '<button type="button" class="a-new">New chat</button>' +
      '<button type="button" class="a-close" aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>' +
      '<div class="a-note" hidden><span></span><button type="button">Check again</button></div>' +
      '<div class="a-list" aria-live="polite"></div>' +
      '<div class="a-meter" aria-label="Usage">' +
      '<div class="m-cell" id="m-ctx"><div class="m-top"><span></span><b></b></div><div class="m-bar"><i></i></div></div>' +
      '<div class="m-cell" id="m-5h"><div class="m-top"><span></span><b></b></div><div class="m-bar"><i></i></div></div>' +
      '<div class="m-line"></div></div>' +
      '<form class="a-form"><textarea rows="1" aria-label="Question" placeholder="Ask about a company, a number or a scenario"></textarea>' +
      '<div class="a-foot"><span class="a-chip">Sees: portfolio, research notes</span><span class="a-chip">Claude, subscription</span>' +
      '<button type="submit" class="a-send" aria-label="Send" title="Send">' +
      '<svg class="i-send" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>' +
      '<svg class="i-stop" viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="1.5"/></svg></button></div></form>';
    document.body.appendChild(panel);
    list = panel.querySelector(".a-list"); input = panel.querySelector("textarea");
    sendBtn = panel.querySelector(".a-send"); note = panel.querySelector(".a-note");
    noteText = note.querySelector("span"); newBtn = panel.querySelector(".a-new"); meter = panel.querySelector(".a-meter");

    openBtn.addEventListener("click", () => (panel.classList.contains("open") ? close() : open()));
    panel.querySelector(".a-close").addEventListener("click", close);
    newBtn.addEventListener("click", newChat);
    note.querySelector("button").addEventListener("click", checkStatus);
    panel.querySelector("form").addEventListener("submit", (e) => { e.preventDefault(); send(); });
    input.addEventListener("input", autosize);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!busy) send(); }
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && panel.classList.contains("open")) close(); });
    restore(); paintAll(); paintMeter(); setBusy(false);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build);
  else build();
})();
