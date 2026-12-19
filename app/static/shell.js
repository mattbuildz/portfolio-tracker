"use strict";

/* The top bar's search box: type a ticker or a name, pick a company, land on
   its page. Searches what the app already knows — holdings and researched
   companies — and offers to open any other ticker as typed. Loaded last. */

(function () {
  const input = $("search"), list = $("search-list");
  if (!input || !list) return;
  let items = [], active = -1;

  function known() {
    const out = new Map();
    for (const p of (typeof POSITIONS !== "undefined" ? POSITIONS : []))
      out.set(p.t, { t: p.t, name: p.name || p.t, note: p.parked ? "bond" : "held" });
    const r = typeof researchList === "function" ? researchList() : { companies: [] };
    for (const c of r.companies || [])
      if (!out.has(c.ticker)) out.set(c.ticker, { t: c.ticker, name: c.name || c.ticker, note: c.held ? "held" : "researched" });
    for (const t of (SERVER && SERVER.profiles) || [])
      if (!out.has(t)) out.set(t, { t, name: t, note: "profile" });
    return [...out.values()];
  }

  function close() { list.hidden = true; input.setAttribute("aria-expanded", "false"); active = -1; }
  function pick(it) {
    close();
    input.value = "";
    input.blur();
    if (typeof openCompany === "function") openCompany(it.t, "overview");
  }
  function paint() {
    list.textContent = "";
    items.forEach((it, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "option");
      b.className = "search-item" + (i === active ? " on" : "");
      b.innerHTML = '<span class="tkr"></span><span class="sn"></span><span class="sc"></span>';
      b.children[0].textContent = it.t;
      b.children[1].textContent = it.name === it.t ? "" : it.name;
      b.children[2].textContent = it.note;
      b.addEventListener("mousedown", (e) => { e.preventDefault(); pick(it); });
      list.appendChild(b);
    });
    list.hidden = !items.length;
    input.setAttribute("aria-expanded", String(!list.hidden));
  }
  function update() {
    const q = input.value.trim().toLowerCase();
    if (!q) { items = []; return paint(); }
    const score = (c) => c.t.toLowerCase() === q ? 0 : c.t.toLowerCase().startsWith(q) ? 1
      : c.name.toLowerCase().startsWith(q) ? 2 : c.name.toLowerCase().includes(q) ? 3 : 9;
    items = known().map(c => [score(c), c]).filter(x => x[0] < 9).sort((a, b) => a[0] - b[0]).map(x => x[1]).slice(0, 8);
    const raw = input.value.trim().toUpperCase();
    if (/^[A-Z0-9.\-]{1,10}$/.test(raw) && !items.some(c => c.t === raw)) items.push({ t: raw, name: "", note: "open as typed" });
    active = items.length ? 0 : -1;
    paint();
  }

  input.addEventListener("input", update);
  input.addEventListener("focus", update);
  input.addEventListener("blur", close);
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!items.length) return;
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      paint();
    } else if (e.key === "Enter") {
      if (items[active]) { e.preventDefault(); pick(items[active]); }
    } else if (e.key === "Escape") { input.value = ""; close(); input.blur(); }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      input.focus();
    }
  });
})();
