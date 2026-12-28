// The Trades tab's own arithmetic: order of rows, split scale, per-company books. No page, no network.
const assert = require("assert");
const { tradeRows, tradeBooks, bigMoney } = require("../app/static/trades.js");

const list = [
  { id: "open", kind: "buy", ticker: "AAA", date: "", shares: 10, price: 100, seq: 0, shares_after: 10, avg_after: 100 },
  { id: "b1", kind: "buy", ticker: "AAA", date: "2026-01-05", shares: 10, price: 200, seq: 1, shares_after: 20, avg_after: 150 },
  { id: "sp1", kind: "split", ticker: "AAA", date: "2026-02-01", ratio: 10, seq: 2, shares_after: 200, avg_after: 15 },
  { id: "s1", kind: "sell", ticker: "AAA", date: "2026-02-01", shares: 50, price: 20, seq: 3, shares_after: 150, avg_after: 15, realised: 250 },
  { id: "int", kind: "income", ticker: "", date: "2026-02-01", amount: 1 },
  { id: "sp2", kind: "split", ticker: "AAA", date: "2026-03-01", ratio: 2, seq: 4, shares_after: 300, avg_after: 7.5 },
  { id: "o1", kind: "buy", ticker: "BBB", date: "2026-03-02", shares: 1, price: 5, seq: 5, shares_after: 1, avg_after: 5 },
];
const rows = tradeRows(list), later = Object.fromEntries(rows.map(r => [r.id, r.later]));

// newest first; one day keeps the order of the ledger; undated rows close the list
assert.deepStrictEqual(rows.map(r => r.id), ["o1", "sp2", "int", "s1", "sp1", "b1", "open"]);
// a price is divided by the splits that came after it: a split is already on the scale it made
assert.deepStrictEqual(later, { o1: 1, sp2: 1, int: 1, s1: 2, sp1: 2, b1: 20, open: 20 });
assert(!("later" in list[0]), "the state's own rows are left alone");

const books = tradeBooks(rows);
assert.deepStrictEqual(Object.keys(books).sort(), ["AAA", "BBB"]);
assert.deepStrictEqual(books.AAA, { shares: 300, avg: 7.5, realised: 250, sales: 1, n: 5 });
assert.deepStrictEqual(tradeBooks([]), {});

assert.strictEqual(bigMoney(1.874e12), "$1.87T");
assert.strictEqual(bigMoney(75.47e9), "$75.47B");
assert.strictEqual(bigMoney(-1.5e6), "−$1.50M");
assert.strictEqual(bigMoney(950), "$950");
console.log("ok");
