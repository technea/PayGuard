import test from "node:test";
import assert from "node:assert/strict";
import { calculateStockRiskPlan } from "../public/assets/js/stockshield-risk-calculator.mjs";

test("position size uses account risk budget and modeled round-trip costs", () => {
  const result = calculateStockRiskPlan({
    riskBudgetMode: "percent", accountEquity: 50000, riskBudgetValue: 2,
    entryPrice: 100, stopPrice: 90, targetPrice: 120,
    buyFeePct: 1, buySlippagePct: 0.5, sellFeePct: 1, sellSlippagePct: 0.5,
  });
  assert.equal(result.ok, true);
  assert.equal(result.riskBudgetUsd, 1000);
  assert.ok(Math.abs(result.riskPerShareUsd - 12.85) < 1e-10);
  assert.equal(result.limitingCap, "risk budget");
  assert.equal(result.plannedShares, 77.821);
  assert.ok(result.targetPnlUsd > 0);
  assert.ok(result.rewardRiskRatio > 1);
});

test("reported reserve and real volume caps limit the risk-sized position", () => {
  const result = calculateStockRiskPlan({
    riskBudgetMode: "fixed", riskBudgetValue: 500,
    entryPrice: 50, stopPrice: 45,
    poolLiquidityUsd: 100000, reserveCapPct: 1,
    volume24hUsd: 10000, volumeCapPct: 5,
  });
  assert.equal(result.ok, true);
  assert.equal(result.plannedShares, 10);
  assert.equal(result.limitingCap, "24-hour volume cap");
  assert.equal(result.positionNotionalUsd, 500);
  assert.equal(result.reserveExposurePct, 0.5);
  assert.equal(result.volumeParticipationPct, 5);
});

test("missing volume or reserve data never substitutes a fabricated value", () => {
  const result = calculateStockRiskPlan({
    riskBudgetMode: "fixed", riskBudgetValue: 100,
    entryPrice: 10, stopPrice: 9, volumeCapPct: 5,
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /real 24-hour pool volume is unavailable/);
});

test("invalid long stop, target, and cost assumptions fail clearly", () => {
  const base = { riskBudgetMode: "fixed", riskBudgetValue: 100, entryPrice: 10, stopPrice: 9 };
  assert.match(calculateStockRiskPlan({ ...base, stopPrice: 10 }).error, /stop must be below/);
  assert.match(calculateStockRiskPlan({ ...base, targetPrice: 10 }).error, /target must be above/);
  assert.match(calculateStockRiskPlan({ ...base, sellFeePct: 100 }).error, /between 0% and 100%/);
});
