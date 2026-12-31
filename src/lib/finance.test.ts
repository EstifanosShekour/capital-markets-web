import test from "node:test";
import assert from "node:assert/strict";
import { computePerformance, type Lot } from "./finance.ts";

// Labor Day, Mon 2026-09-07, is a weekday with no market prices.
const lot = (ticker: string, buyDate: string, buyPrice: number | null = 100): Lot =>
  ({ ticker, shares: 1, buyPrice, buyDate });
const A = { "2026-09-03": 100, "2026-09-04": 100, "2026-09-08": 200, "2026-09-09": 200 };
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} !== ${b}`);
const run = (lots: Lot[], prices: Record<string, Record<string, number>>) =>
  computePerformance(lots, prices, null);

test("a later deposit does not count as return", () => {
  const r = run([lot("A", "2026-09-03"), lot("B", "2026-09-08", 50)],
    { A, B: { "2026-09-08": 50, "2026-09-09": 50 } });
  near(r.metrics.twrTotal, 1);
});

test("holiday purchase of a ticker with no earlier prices keeps other returns", () => {
  const r = run([lot("A", "2026-09-03"), lot("B", "2026-09-07", 50)],
    { A, B: { "2026-09-08": 50, "2026-09-09": 50 } });
  near(r.metrics.twrTotal, 1);
});

test("holiday purchase enters at the next trading day's price, not the previous close", () => {
  const r = run([lot("A", "2026-09-03"), lot("B", "2026-09-07", 80)],
    { A: { ...A, "2026-09-08": 100, "2026-09-09": 100 },
      B: { "2026-09-03": 40, "2026-09-04": 40, "2026-09-08": 80, "2026-09-09": 80 } });
  near(r.metrics.twrTotal, 0);
});

test("portfolio started on a holiday", () => {
  const r = run([lot("A", "2026-09-07", null)], { A: { "2026-09-08": 200, "2026-09-09": 220 } });
  near(r.metrics.twrTotal, 0.1);
  near(r.metrics.totalCost, 200);
  assert.ok(r.portfolioValue.every(Number.isFinite));
});

test("a ticker with empty or missing history is reported, not allowed to wipe the portfolio", () => {
  const r = run([lot("A", "2026-09-03"), lot("TYPO", "2026-09-03"), lot("GONE", "2026-09-03")],
    { A, TYPO: {} });
  near(r.metrics.twrTotal, 1);
  near(r.metrics.totalValue, 200);
  assert.deepEqual(r.positions.map((p) => p.ticker), ["A"]);
  assert.deepEqual(r.unpriced, ["TYPO", "GONE"]);
});

test("a purchase newer than the latest price uses the last known price", () => {
  const today = new Date();
  while ([0, 6].includes(today.getUTCDay())) today.setUTCDate(today.getUTCDate() - 1);
  const r = run([lot("A", "2026-09-03"), lot("A", today.toISOString().slice(0, 10), 200)], { A });
  near(r.metrics.twrTotal, 1);
  near(r.metrics.totalValue, 400);
});
