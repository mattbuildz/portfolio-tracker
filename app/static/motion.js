"use strict";

/* Motion shared by the screens: animation as promises that always settle, FLIP,
   windows that grow out of what was clicked, number and SVG helpers. The end
   state never depends on an animation: with reduced motion, or in a hidden tab,
   everything lands at once. Loaded after app.js and visuals.js, before the
   screens. Each screen takes its own copy with M.scope(), so rebuilding one
   (restart()) stops only its own timers and listeners. */

function makeMotion() {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  const EASE = { out: "cubic-bezier(.16,1,.3,1)", inout: "cubic-bezier(.76,0,.24,1)", back: "cubic-bezier(.34,1.56,.64,1)", gone: "cubic-bezier(.36,0,.66,-.56)" };
  const fn = { out: (t) => 1 - Math.pow(1 - t, 4), inout: (t) => (t < .5 ? 8 * t ** 4 : 1 - Math.pow(-2 * t + 2, 4) / 2), linear: (t) => t };
  const still = () => reduce.matches;
  const calm = () => still() || document.hidden;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  let life = new AbortController();      // aborted by restart(), so nothing keeps running behind a screen that was rebuilt

  /* element animation as a promise that always settles */
  function play(el, frames, o = {}) {
    const opt = { duration: 700, easing: EASE.out, fill: "backwards", ...o };
    if (calm() || !el || !el.animate) return Promise.resolve();
    const a = el.animate(frames, opt);
    return Promise.race([a.finished.catch(() => {}), new Promise((ok) => setTimeout(ok, opt.duration + (opt.delay || 0) + 150))]);
  }
  /* step(k) with k from 0 to 1; the last call is always step(1) */
  function tween(step, o = {}) {
    const { duration = 700, ease = "out", delay = 0 } = o, sig = life.signal;
    return new Promise((ok) => {
      if (calm()) { step(1); return ok(); }
      let t0 = 0, done = false;
      const end = () => { if (done) return; done = true; if (!sig.aborted) step(1); ok(); };
      const f = (t) => { if (done) return; if (sig.aborted) return end(); t0 = t0 || t; const k = (t - t0) / duration; if (k >= 1) return end(); step(fn[ease](Math.max(0, k))); requestAnimationFrame(f); };
      step(0);
      setTimeout(() => requestAnimationFrame(f), delay);
      setTimeout(end, duration + delay + 250);
    });
  }
  /* a number that counts from its last value (or 0) to `to` */
  function count(el, to, fmt, o = {}) {
    if (!el) return Promise.resolve();
    const from = o.from ?? el._n ?? 0; el._n = to;
    return tween((k) => { el.textContent = fmt(k === 1 ? to : from + (to - from) * k); }, { duration: 900, ...o });
  }
  /* elements enter one after another; the total delay never passes 1.2 s */
  function enter(els, o = {}) {
    els = [...els]; const gap = Math.min(o.gap ?? 60, 1200 / Math.max(1, els.length));
    return Promise.all(els.map((el, i) => play(el, o.frames || [{ opacity: 0, transform: `translateY(${o.y ?? 14}px)` }, { opacity: 1, transform: "none" }],
      { duration: o.duration || 700, easing: o.easing || EASE.out, delay: (o.delay || 0) + i * gap })));
  }
  /* draw an SVG stroke from its start */
  function draw(path, o = {}) {
    if (!path || calm()) return Promise.resolve();
    const dash = path.getAttribute("stroke-dasharray"), n = path.getTotalLength();
    path.style.strokeDasharray = n + " " + n;
    return play(path, [{ strokeDashoffset: n }, { strokeDashoffset: 0 }], { duration: 1100, easing: EASE.inout, ...o })
      .then(() => { path.style.strokeDasharray = ""; if (dash) path.setAttribute("stroke-dasharray", dash); });
  }
  /* FLIP on [data-id]: measure, render, play from the old place. Moves under 2 px stay still. sizes:true also scales. */
  function flip(root, render, o = {}) {
    const all = () => [...root.querySelectorAll("[data-id]")];
    const before = new Map(all().map((e) => [e.dataset.id, e.getBoundingClientRect()]));
    render();
    return Promise.all(all().map((el, i) => {
      const was = before.get(el.dataset.id), now = el.getBoundingClientRect(), delay = Math.min(i * (o.gap || 0), 1200);
      if (!was) return play(el, [{ opacity: 0, transform: "scale(.6)" }, { opacity: 1, transform: "none" }], { duration: 450, easing: EASE.back, delay });
      const dx = was.left - now.left, dy = was.top - now.top, sx = o.sizes && now.width ? was.width / now.width : 1, sy = o.sizes && now.height ? was.height / now.height : 1;
      if (Math.abs(dx) < 2 && Math.abs(dy) < 2 && Math.abs(sx - 1) < .01 && Math.abs(sy - 1) < .01) return null;
      return play(el, [{ transformOrigin: "0 0", transform: `translate(${dx}px,${dy}px) scale(${sx},${sy})` }, { transformOrigin: "0 0", transform: "none" }], { duration: 700, easing: EASE.inout, delay });
    }));
  }
  const onto = (a, b) => `translate(${a.left - b.left}px,${a.top - b.top}px) scale(${a.width / b.width},${a.height / b.height})`;
  /* a window that grows out of `origin` and goes back into it. Returns { win, close }. */
  function modal(origin, title, html, o = {}) {
    const back = document.createElement("div"), behind = document.querySelectorAll("body > header, body > nav, body > main"), last = document.activeElement;
    back.className = "mo-back";
    back.innerHTML = `<div class="mo-win ${o.cls || ""}" role="dialog" aria-modal="true" aria-label="${esc(title)}" tabindex="-1"><h2>${esc(title)}</h2><button class="mo-x" type="button" aria-label="Close">✕</button><div class="mo-body">${html}</div></div>`;
    document.body.append(back); behind.forEach((e) => { e.inert = true; });
    const win = back.firstChild, box = () => origin && origin.isConnected ? origin.getBoundingClientRect() : null;
    let open = true;
    const a = box(), b = win.getBoundingClientRect();
    play(back, [{ backgroundColor: "transparent", backdropFilter: "blur(0)" }, {}], { duration: 400 });
    if (a && a.width) play(win, [{ transformOrigin: "0 0", transform: onto(a, b), opacity: .3 }, { transformOrigin: "0 0", transform: "none", opacity: 1 }], { duration: 550 });
    play(win.querySelector(".mo-body"), [{ opacity: 0 }, { opacity: 1 }], { duration: 350, delay: 200 });
    win.focus({ preventScroll: true });
    async function close() {
      if (!open) return; open = false; removeEventListener("keydown", key, true);
      const to = box(), at = win.getBoundingClientRect();
      play(back, [{}, { backgroundColor: "transparent", backdropFilter: "blur(0)" }], { duration: 420, fill: "both" });
      if (to && to.width) await play(win, [{ transformOrigin: "0 0", transform: "none", opacity: 1 }, { transformOrigin: "0 0", transform: onto(to, at), opacity: 0 }], { duration: 420, easing: EASE.inout, fill: "both" });
      back.remove(); behind.forEach((e) => { e.inert = false; }); if (last && last.isConnected) last.focus({ preventScroll: true });
      if (origin && origin.isConnected) play(origin, [{ transform: "scale(1.06)" }, { transform: "none" }], { duration: 300, easing: EASE.back });
      if (o.onClose) o.onClose();
    }
    const key = (e) => {
      if (e.key === "Escape") { e.stopPropagation(); close(); }
      if (e.key !== "Tab") return;
      const f = [...win.querySelectorAll("button,a[href],input,select,textarea,[tabindex='0']")].filter((x) => !x.disabled && x.offsetParent);
      if (!f.length) return;
      if (e.shiftKey && (document.activeElement === f[0] || document.activeElement === win)) { e.preventDefault(); f.at(-1).focus(); }
      else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
    };
    addEventListener("keydown", key, true);
    back.addEventListener("click", (e) => { if (e.target === back || e.target.closest(".mo-x")) close(); });
    return { win, close };
  }
  /* runs fn(el) once, when el scrolls into view; at once when motion is off */
  function onView(el, run) {
    if (still() || !("IntersectionObserver" in window)) return run(el);
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); run(el); } }, { threshold: .15 });
    io.observe(el); life.signal.addEventListener("abort", () => io.disconnect());
  }
  let tipEl;
  function tip(html, x, y) {
    tipEl = tipEl || document.body.appendChild(Object.assign(document.createElement("div"), { className: "mo-tip" }));
    if (!html) return tipEl.classList.remove("on");
    tipEl.innerHTML = html; tipEl.classList.add("on");
    const r = tipEl.getBoundingClientRect();
    tipEl.style.transform = `translate(${Math.max(8, Math.min(innerWidth - r.width - 8, x + 14))}px,${y - r.height - 14 < 8 ? y + 18 : y - r.height - 14}px)`;
  }
  function toast(text) {
    document.querySelectorAll(".mo-toast").forEach((e) => e.remove());
    const el = Object.assign(document.createElement("div"), { className: "mo-toast", textContent: text }); el.setAttribute("role", "status");
    document.body.append(el); setTimeout(() => el.remove(), 2600);
  }

  const MINUS = "\u2212", n = (v, d) => Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const money = (v, d = 2) => (v < 0 ? MINUS : "") + "$" + n(v, d);
  const signed = (v, d = 2) => (v < 0 ? MINUS : "+") + "$" + n(v, d);
  const pct = (v, d = 1) => (v < 0 ? MINUS : "") + n(v, d) + "%";
  const spct = (v, d = 1) => (v < 0 ? MINUS : "+") + n(v, d) + "%";
  const pp = (v, d = 1) => (v < 0 ? MINUS : "+") + n(v, d) + " pp";
  const num = (v, d = 2) => (v < 0 ? MINUS : "") + n(v, d);
  const day = (iso, o) => new Date(iso.slice(0, 10) + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC", ...o });

  const lin = (a, b, c, d) => (v) => (b === a ? c : c + (v - a) / (b - a) * (d - c));
  const line = (pts) => pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(2) + " " + p[1].toFixed(2)).join("");
  const arc = (cx, cy, r, a0, a1) => { const p = (a) => [cx + r * Math.sin(a), cy - r * Math.cos(a)], [x0, y0] = p(a0), [x1, y1] = p(Math.min(a1, a0 + Math.PI * 2 - .0001)); return `M${x0} ${y0}A${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1} ${y1}`; };   // angles in radians, 0 at 12 o'clock, clockwise
  /* squarified treemap: values (largest first) -> [{x,y,w,h}] */
  function treemap(vals, W, H) {
    const sum = vals.reduce((a, b) => a + b, 0) || 1, area = vals.map((v) => v / sum * W * H), out = [];
    let x = 0, y = 0, w = W, h = H, i = 0;
    while (i < area.length) {
      const side = Math.min(w, h), row = []; let s = 0, worst = Infinity;
      while (i + row.length < area.length) {
        const a = area[i + row.length], t = s + a, all = row.concat(a), k = Math.max(...all.map((v) => Math.max(side * side * v / (t * t), t * t / (side * side * v))));
        if (k > worst) break; worst = k; row.push(a); s = t;
      }
      const th = s / side; let at = 0;
      for (const a of row) { const l = a / th; out.push(w >= h ? { x, y: y + at, w: th, h: l } : { x: x + at, y, w: l, h: th }); at += l; }
      if (w >= h) { x += th; w -= th; } else { y += th; h -= th; }
      i += row.length;
    }
    return out;
  }
  const el = (html) => { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; };
  return { EASE, still, calm, play, tween, count, enter, draw, flip, modal, onView, tip, toast, esc, money, signed, pct, spct, pp, num, day, lin, line, arc, treemap, el,
    get signal() { return life.signal; }, restart() { life.abort(); life = new AbortController(); tip(""); } };
}
const M = makeMotion();        // page-wide: windows, tooltips, numbers
M.scope = makeMotion;          // const MO = M.scope(): one per screen, with its own signal and restart()
