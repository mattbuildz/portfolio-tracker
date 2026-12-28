"use strict";

/* "How it's counted" on the Performance tab: the way each figure is worked out, cut
   into steps and filled in with the portfolio's own numbers. perfSteps() is pure and
   returns {title, means, lines, symbols, table} per step: a plain sentence, then the
   rule in symbols, the same with the numbers and the result, then what the symbols
   stand for. The numbers have enough digits to be worked out again by hand:
   scripts/test_performance.js does. Loaded after performance.js, whose functions
   give every result here, so the window cannot disagree with the chart. */

if (typeof module !== "undefined") Object.assign(globalThis, require("./performance.js"));

const howNum = (v, digits = 6) => v.toLocaleString("en-US", { maximumSignificantDigits: digits }).replace("-", "\u2212");
const howPct = (v, dp = 2) => (v < 0 ? "\u2212" : "") + Math.abs(v).toFixed(dp) + "%";
const howUsd = (v) => (v < 0 ? "\u2212" : "") + "$" + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const howSup = (base, power) => `${base}<sup>${power}</sup>`;
const howIn = (v) => (v < 0 ? `(${howNum(v)})` : howNum(v));        // a negative number inside a formula
const HOW_INDICES = ["SMH", "NASDAQ 100", "S&P 500"];

/* method: one of PERF_METHODS, or "risk" for the card below the chart; index: the one worked through. */
function perfSteps(d, method, index) {
  const out = [], add = (title, means, lines, symbols, table) =>
    out.push({ title, means, symbols: symbols || "", table: table || null, lines: (lines || []).map(([rule, put, res]) => ({ rule, put, res })) });
  const n = d.dates.length, last = n - 1, V = d.value[last], net = d.invested[last];
  const day = d.dates.map(x => Date.parse(x) / 864e5), years = (day[last] - day[0]) / 365;
  const have = HOW_INDICES.filter(k => d.benchmarks[k]);
  const level = (line, i) => 1 + line[i] / 100;

  /* ---- shared first steps: where the prices come from and what a day is worth ---- */
  const own = Object.entries(d.holdings || {}).map(([t, h]) => [t, h.shares[last], h.close[last]]).filter(r => r[2]).sort((a, b) => b[1] * b[2] - a[1] * a[2]);
  const skipped = [...(d.parked || []), ...(d.left_out || [])];
  add("Get the prices",
    `The app asks CNBC for the daily closing prices of every company you have held, one company at a time, and of ${have.join(", ") || "the indices"}. It gets about two years of days. ` +
    "It asks at most once an hour and keeps every day it has ever downloaded on your computer. Only the ticker is sent, never how much you own.",
    [], "A close is the last price of the regular US session, corrected for share splits. The newest day can be the latest price while the market is open. On a day without trading the previous close stands." +
    (skipped.length ? ` ${skipped.join(", ")}: left out, because there is no price history for it.` : ""));
  const worth = () => add("Work out what the portfolio was worth, V",
    `For each of the ${n} days since ${d.dates[0]} the app replays your trades to see how many shares you held that evening, multiplies them by that day's close, company by company, and adds them up. This is ${d.dates[last]}:`,
    [["V = Σ (shares × close)", own.length ? own.map(r => howUsd(r[1] * r[2])).join(" + ") : "nothing held", howUsd(V)]],
    "Σ means: add up over all companies. A company you have sold counts on the days you held it.",
    own.length ? { head: ["Company", "Shares", "Close", "Worth"], rows: own.map(r => [r[0], howNum(r[1], 8), howUsd(r[2]), howUsd(r[1] * r[2])]) } : null);

  const twr = () => {
    /* A day with a purchase shows best why the money paid in has to come off. */
    const paid = (i) => d.invested[i] - d.invested[i - 1], step = (i) => level(d.portfolio, i) / level(d.portfolio, i - 1);
    let at = last;
    for (let i = last; i > 0; i--) if (paid(i) > 0.005 && d.value[i - 1] > 0 && Math.abs(d.value[i] / (d.value[i - 1] + paid(i)) - step(i)) < 5e-5) { at = i; break; }
    if (n < 2) return;
    const bought = Math.max(paid(at), 0), fits = Math.abs(d.value[at] / (d.value[at - 1] + bought) - step(at)) < 5e-5;
    add("Return of one day, r", "What the money did that day. New money joins the starting amount, so paying in never looks like a gain." +
      (fits ? ` ${d.dates[at]}${bought ? ", the last day with a purchase, less any dividend or interest paid that day" : ""}:` : ""),
      [["r = (V + sold + income) ÷ (V<sub>before</sub> + bought) − 1", ...(fits ? [`${howUsd(d.value[at])} ÷ (${howUsd(d.value[at - 1])} + ${howUsd(bought)}) − 1`, howPct((step(at) - 1) * 100, 3)] : ["", ""])]],
      "<i>V<sub>before</sub></i> is the value the evening before. <i>sold</i> is what sales brought that day, <i>income</i> the dividends and interest: both left the shares, but they are still yours.");
    add("Multiply the days, TWR", `Returns build on each other, so the days are multiplied, not added. That is ${n} days in a row; the last one joins what was there before:`,
      [["TWR = (1 + r<sub>1</sub>) × (1 + r<sub>2</sub>) × … − 1", `${howNum(level(d.portfolio, last - 1))} × ${howNum(step(last))} − 1`, howPct(d.portfolio[last])]],
      "Each day weighs the same, however much money was in. That is why it judges the picks, and why it can be far from what you earned.");
  };

  const index1 = () => add("The indices", "An index has no payments, so its return is just its last close over its first. Yours is compared with these. The first is the close before your first purchase.",
    have.map(k => [`${k} = last ÷ first − 1`, `${howNum(level(d.benchmarks[k], last) * 100)} ÷ 100 − 1`, howPct(d.benchmarks[k][last])]), "Written so that the first close is 100. The S&P 500 and NASDAQ 100 are without dividends.");

  if (method === "twr") {
    worth(); twr(); index1();
    add(`The flat ${PERF_RATE}% line`, "What a savings account at a fixed rate would have made, for scale.",
      [[`(1 + ${PERF_RATE}%)<sup>years</sup> − 1`, `${howSup(1 + PERF_RATE / 100, howNum(years))} − 1`, howPct(((1 + PERF_RATE / 100) ** years - 1) * 100)]]);
    return out;
  }

  if (method === "xirr" || method === "paid") {
    worth();
    const same = samePayments(d), flows = d.invested.map((v, i) => [i, v - (i ? d.invested[i - 1] : 0)]).filter(f => Math.abs(f[1]) > 0.005);
    if (method === "xirr") {
      const rate = same.rates.portfolio;
      if (rate === null || rate === undefined) { add("The yearly rate, r", "It needs at least 30 days since the first payment.", []); return out; }
      const g = 1 + rate / 100, t = (i) => (day[last] - day[i]) / 365;
      add("List your payments", `Every day on which money went in or came out: ${flows.length} of them. A purchase is money in; a sale, a dividend or interest is money out, with a minus. The last column is what each has become by now at the rate found in the next step.`,
        [], "<i>C</i> is one payment, <i>t</i> the years from it until today: days ÷ 365.",
        { head: ["Date", "C", "t, years", "C × (1 + r)<sup>t</sup>"], rows: flows.map(([i, c]) => [d.dates[i], howUsd(c), t(i).toFixed(3), howUsd(c * g ** t(i))]),
          foot: ["Together", howUsd(net), "", howUsd(flows.reduce((s, [i, c]) => s + c * g ** t(i), 0))] });
      const [i0, c0] = flows[0];
      add("Find the yearly rate, r", "Imagine a savings account with one fixed rate. Which rate would turn the same payments, on the same days, into what you have today? No formula gives it directly, so the app tries a rate, sees whether the sum is too big or too small, and halves the range 50 times.",
        [["Σ C × (1 + r)<sup>t</sup> = V", "the last column above", howUsd(V)], ["first payment: C × (1 + r)<sup>t</sup>", `${howUsd(c0)} × ${howSup(howNum(g, 8), howNum(t(i0)))}`, howUsd(c0 * g ** t(i0))], ["r", "the rate that fits", howPct(rate) + " a year"]],
        "Recent money has a small <i>t</i>, so it is not blamed for having had no time to grow.");
      const T = t(i0);
      add("From a yearly rate to the chart", "The chart shows the whole stretch, not a year, so the rate is carried over the time since the first payment.",
        [["(1 + r)<sup>T</sup> − 1", `${howSup(howNum(g, 8), howNum(T))} − 1`, howPct(same.portfolio[last])]], "<i>T</i> is the years since the first payment.");
      add("The same payments in each index", "On each of those days the same amount buys units of the index at its close, and money you took out sells units. What the units are worth today goes through the same search for a rate.",
        have.filter(k => same.worth[k] !== null).map(k => [`${k}: units × last close`, `${howNum(same.worth[k] / level(d.benchmarks[k], last) / 100, 8)} × ${howNum(level(d.benchmarks[k], last) * 100, 8)}`, howUsd(same.worth[k])]),
        "units = Σ (C ÷ close that day), with the first close written as 100.",
        { head: ["", "Worth today", "r, a year", "On the chart"], rows: [["You", howUsd(V), howPct(rate), howPct(same.portfolio[last])], ...have.map(k =>
          [k, same.worth[k] === null ? "ran out" : howUsd(same.worth[k]), same.rates[k] === null ? "—" : howPct(same.rates[k]), same.benchmarks[k][last] === null ? "—" : howPct(same.benchmarks[k][last])])] });
      return out;
    }
    const most = Math.max(...d.invested), ways = threeWays(d, same);
    const into = flows.filter(f => f[1] > 0).reduce((s, f) => s + f[1], 0), back = into - net;
    add("Money left in, W", "What you put in, minus what came back from sales, dividends and interest.",
      [["W = money in − money out", `${howUsd(into)} − ${howUsd(back)}`, howUsd(net)]], "Counted by day: a purchase paid for by a sale of the same day is not new money.");
    add("The most you ever had in, M", "The highest W has been on any day. Money from a sale that you put into the next buy is the same money, so it counts once.",
      [["M = the highest W so far", d.dates[d.invested.indexOf(most)], howUsd(most)]]);
    add("Profit", "What it is worth now, minus what you left in.", [["P = V − W", `${howUsd(V)} − ${howUsd(net)}`, howUsd(V - net)]]);
    if (ways.portfolio.paid !== null) add("On the money paid in", "Profit as a part of your money. The chart does this for every day.", [["P ÷ M", `${howUsd(V - net)} ÷ ${howUsd(most)}`, howPct(ways.portfolio.paid)]],
      "There is no time in it: 4% in a month and 4% in five years look the same.");
    add("The same payments in each index", "Each payment buys units of the index at that day's close. What they are worth today takes the place of V; W and M stay yours.",
      have.filter(k => ways[k].paid !== null).map(k => [`${k}: (V<sub>index</sub> − W) ÷ M`, `(${howUsd(same.worth[k])} − ${howUsd(net)}) ÷ ${howUsd(most)}`, howPct(ways[k].paid)]));
    return out;
  }

  /* ---- "ahead" and "risk": both rest on the fit of daily returns to the index ---- */
  const risk = riskAgainst(d, index), ok = risk && risk.beta !== null;
  const pastBeta = () => {
    add("Take off what cash would have paid, f", `Every day the app takes your return and that of ${index}, and subtracts what money without risk earns meanwhile. Only the rest is a reward for risk.`,
      [["f = (1 + 4%)<sup>days ÷ 365</sup> − 1".replace("4%", RISK_FREE + "%"), `${howSup(1 + RISK_FREE / 100, "1 ÷ 365")} − 1`, howPct(((1 + RISK_FREE / 100) ** (1 / 365) - 1) * 100, 4)]],
      `<i>days</i> is 1, or 3 over a weekend. ${RISK_FREE}% a year is an assumption. Below, <i>y</i> is your daily return minus f, <i>x</i> that of ${index} minus f.`);
    add("Your past beta, β", `How strongly your days followed those of ${index}. The ${risk.n} pairs of days are compared one by one: on days when both were above their average, or both below, the covariance grows.`,
      [["cov = Σ (x − mean x)(y − mean y) ÷ (N − 1)", `${risk.n} pairs of days`, howNum(risk.cov)], ["var = Σ (x − mean x)² ÷ (N − 1)", `${risk.n} days of ${index}`, howNum(risk.var)], ["β = cov ÷ var", `${howIn(risk.cov)} ÷ ${howNum(risk.var)}`, howNum(risk.beta, 4)]],
      `<i>N</i> is the number of days. Dividing by the variance takes out how much ${index} itself swings, and leaves how much you move for each 1% of it. This is what you really held, sold companies included.`);
  };
  const few = () => add("Not enough days yet", risk ? `Beta needs at least ${RISK_DAYS} trading days with something held; there are ${risk.n}.` : `${index} is unavailable right now.`);

  if (method === "ahead") {
    worth(); twr();
    if (!ok) { few(); return out; }
    pastBeta();
    const b = d.benchmarks[index], x = level(b, last) / level(b, last - 1) - 1, f = (1 + RISK_FREE / 100) ** ((day[last] - day[last - 1]) / 365) - 1;
    const share = risk.beta * 100;
    add(`${index} at your risk, one day, m`, `A made-up portfolio with ${howPct(share, 0)} of the money in ${index} and ` + (share > 100 ? `the extra ${howPct(share - 100, 0)} borrowed` : `${howPct(100 - share, 0)} in cash`) + `. It swings with ${index} as much as you did. ${d.dates[last]}:`,
      [["m = f + β × (index − f)", `${howPct(f * 100, 4)} + ${howNum(risk.beta)} × (${howPct(x * 100, 4)} − ${howPct(f * 100, 4)})`, howPct((f + risk.beta * (x - f)) * 100, 3)]], `<i>index</i> is the return of ${index} that day.`);
    add("Multiply its days", "The same way as yours.", [["mix = (1 + m<sub>1</sub>) × (1 + m<sub>2</sub>) × … − 1", `${howNum(level(risk.mix, last - 1))} × ${howNum(level(risk.mix, last) / level(risk.mix, last - 1))} − 1`, howPct(risk.mix[last])]]);
    const rows = have.map(k => [k, riskAgainst(d, k), aheadOfRisk(d, k)]).filter(r => r[2]);
    add("How far you are ahead", "Your growth divided by the growth the risk alone would have paid. Zero means the picks added nothing beyond the risk.",
      [["ahead = (1 + TWR) ÷ (1 + mix) − 1", `${howNum(level(d.portfolio, last))} ÷ ${howNum(level(risk.mix, last))} − 1`, howPct(aheadOfRisk(d, index)[last])]], "It is a division, not a subtraction, because both are growth on growth.",
      { head: ["Against", "β", "At your risk", "You are ahead by"], rows: rows.map(([k, r, a]) => [k, r.beta.toFixed(2), howPct(r.mix[last]), howPct(a[last])]) });
    return out;
  }

  const today = betaToday(d, index);
  if (today) {
    const r = today.rows[0];
    add("Beta of each company", `Beta can be worked out for a company you bought yesterday, because only its prices are needed. For each company the app lines up its daily returns with those of ${index}, day by day, over up to two years. ${r.ticker}, your largest:`,
      [["return of a day = close ÷ close before − 1", `for ${r.ticker} and for ${index}`, `${r.days} pairs`], [`cov(${r.ticker}, ${index})`, "do they move together", howNum(r.cov)], [`var(${index})`, "how much the index swings", howNum(r.var)], ["β = cov ÷ var", `${howIn(r.cov)} ÷ ${howNum(r.var)}`, howNum(r.beta, 4)]],
      "Covariance: multiply how far each was from its own average that day, add up all days, divide by their number minus one. Variance is the same for the index with itself.",
      { head: ["Company", "Pairs of days", "cov", "var", "β"], rows: today.rows.map(q => [q.ticker, String(q.days), howNum(q.cov, 4), howNum(q.var, 4), q.beta.toFixed(2)]) });
    add("Beta today", "The average of those betas, where a company counts for as much as its part of the portfolio.",
      [["β = Σ (weight × β of the company)", today.rows.map(q => `${howNum(q.weight, 4)} × ${howIn(q.beta)}`).join(" + "), howNum(today.beta, 4)]], "<i>weight</i> is what the company is worth now, divided by all of them together." + (today.missing.length ? ` ${today.missing.join(", ")}: left out, too little price history.` : ""));
  }
  if (!ok) { few(); return out; }
  pastBeta();
  add("Alpha, a year", `What is left of your average day once the part explained by ${index} is taken off. It uses the past beta, because it judges what you really held.`,
    [["α a day = mean y − β × mean x", `${howIn(risk.my)} − ${howIn(risk.beta)} × ${howIn(risk.mx)}`, howNum(risk.alpha / 25200)], ["α a year = α a day × 252", `${howIn(risk.alpha / 25200)} × 252`, howPct(risk.alpha)]], "A year has about 252 trading days.");
  add("How sure that is", "Alpha is an average of days that jump about, so it has a margin of error. If zero lies inside the range, luck alone could explain the result.",
    [["error = s × √(1 ÷ N + mean x² ÷ ((N − 1) × var)) × 252", `${howNum(risk.spread)} × √(1 ÷ ${risk.n} + ${howIn(risk.mx)}² ÷ (${risk.n - 1} × ${howNum(risk.var)})) × 252`, howPct(risk.error)],
      ["from: α − 2 × error", `${howPct(risk.alpha)} − 2 × ${howPct(risk.error)}`, howPct(risk.alpha - 2 * risk.error)], ["to: α + 2 × error", `${howPct(risk.alpha)} + 2 × ${howPct(risk.error)}`, howPct(risk.alpha + 2 * risk.error)]],
    "<i>s</i> is the usual size of the part of a day that beta does not explain. Four times as many days halve the error.");
  if (today) add("The bar for a year ahead", `If ${index} returned 30% in a year, this is what your present risk should earn. The box on the card takes any other number.`,
    [["cash + β today × (index − cash)", `${RISK_FREE}% + ${howIn(today.beta)} × (30% − ${RISK_FREE}%)`, howPct(RISK_FREE + today.beta * (30 - RISK_FREE))]]);
  return out;
}

const howTable = (t) => `<div class="how-table"><table class="ways"><thead><tr>${t.head.map(h => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>` +
  t.rows.map(r => `<tr>${r.map((c, i) => (i ? `<td class="num">${c}</td>` : `<th scope="row">${M.esc(c)}</th>`)).join("")}</tr>`).join("") + "</tbody>" +
  (t.foot ? `<tfoot><tr>${t.foot.map((c, i) => (i ? `<td class="num">${c}</td>` : `<th scope="row">${c}</th>`)).join("")}</tr></tfoot>` : "") + "</table></div>";
const howSteps = (steps) => steps.map(q => `<li><h3>${M.esc(q.title)}</h3><p>${q.means}</p>` + q.lines.map(l =>
  `<div class="how-f"><span>${l.rule}</span><span class="num">${l.put}</span>${l.res ? `<b class="num">= ${l.res}</b>` : ""}</div>`).join("") +
  (q.table ? howTable(q.table) : "") + (q.symbols ? `<p class="hint">${q.symbols}</p>` : "") + "</li>").join("");

/* `what` is "chart" for the option chosen above the chart, or "risk" for the card under it. */
function openHow(button, what) {
  if (!perfData || !perfData.dates.length) return;
  const method = what === "risk" ? "risk" : perfMethod, name = what === "risk" ? "Return for the risk" : $("perf-method").selectedOptions[0].textContent;
  const pick = method === "ahead" || method === "risk";
  const w = M.modal(button, `How it's counted: ${name}`,
    (pick ? `<label class="how-pick">Worked out against <select class="period-select">${HOW_INDICES.map(k => `<option${k === perfRisk ? " selected" : ""}>${M.esc(k)}</option>`).join("")}</select></label>` : "") +
    '<ol class="how-steps"></ol>', { cls: "how-win" });
  const draw = (index) => { w.win.querySelector(".how-steps").innerHTML = howSteps(perfSteps(perfData, method, index)); };
  draw(perfRisk);
  if (pick) w.win.querySelector(".how-pick select").addEventListener("change", (e) => draw(e.target.value));
}

if (typeof document !== "undefined") document.querySelectorAll("[data-how]").forEach(b => b.addEventListener("click", () => openHow(b, b.dataset.how)));
if (typeof module !== "undefined") module.exports = { perfSteps };
