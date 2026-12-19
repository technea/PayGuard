import test from "node:test";
import assert from "node:assert/strict";
import { calculateTrade, calculateLiquidityPool, calculateCarry } from "../public/assets/js/calculators-core.js";

const tradeInput = (overrides = {}) => ({
  lots: [{ quantity: 10, entryPrice: 100 }],
  currentPrice: 110,
  buyFeePct: 1,
  sellFeePct: 1,
  buySlippagePct: 0,
  sellSlippagePct: 0,
  stopLoss: 90,
  takeProfit: 120,
  equity: 10000,
  riskMode: "percent",
  riskPct: 1,
  concentrationLimitPct: 20,
  minimumRiskReward: 1.5,
  ...overrides
});

const poolInput = (overrides = {}) => ({
  model: "constant-product",
  depositUsd: 1000,
  priceA: 10,
  priceB: 2,
  poolTvl: 9000,
  feePct: 0.3,
  dailyVolume: 100000,
  holdingDays: 30,
  movementAPct: 0,
  movementBPct: 0,
  gasCostUsd: 10,
  transactionCostUsd: 5,
  ...overrides
});

const carryInput = (overrides = {}) => ({
  spotPrice: 100,
  perpetualPrice: 101,
  notional: 10000,
  fundingRatePct: 0.01,
  intervalHours: 8,
  holdingDays: 30,
  borrowAprPct: 5,
  tradeFeePct: 0.05,
  slippagePct: 0.02,
  collateral: 2000,
  maintenanceMarginPct: 0.5,
  fundingShockPct: 0.005,
  direction: "short_perp",
  exitBasisPct: 0,
  ...overrides
});

test("trade calculator combines multiple lots, fees, stop risk, break-even, and risk sizing", () => {
  const result = calculateTrade(tradeInput({
    lots: [{ quantity: 10, entryPrice: 100 }, { quantity: 5, entryPrice: 120 }],
    currentPrice: 110,
    stopLoss: 100,
    takeProfit: 120
  }));
  assert.equal(result.valid, true);
  assert.equal(result.outputs.quantity, 15);
  assert.equal(result.outputs.grossInvested, 1600);
  assert.equal(result.outputs.entryCosts, 16);
  assert.equal(result.outputs.averageEntry, 1600 / 15);
  assert.equal(result.outputs.investedCapital, 1616);
  assert.equal(result.outputs.estimatedExitCosts, 16.5);
  assert.equal(result.outputs.estimatedExitValue, 1633.5);
  assert.equal(result.outputs.unrealizedPnl, 34);
  assert.equal(result.outputs.estimatedRealizedPnl, 17.5);
  assert.ok(Math.abs(result.outputs.breakEvenPrice - (1616 / 14.85)) < 1e-10);
  assert.ok(Math.abs(result.outputs.maximumLossAtStop - 131) < 1e-10);
  assert.ok(Math.abs(result.outputs.takeProfitReturn - 166) < 1e-10);
  assert.equal(result.outputs.partialExits.length, 3);
  assert.ok(Number.isFinite(result.outputs.riskSizedQuantity));
});

test("trade calculator returns fee-adjusted payoff curve points and decision markers", () => {
  const result = calculateTrade(tradeInput());
  assert.equal(result.valid, true);
  const curve = result.outputs.payoffCurve;
  assert.equal(curve.points.length, 41);
  assert.ok(curve.points[0].price < 90);
  assert.ok(curve.points.at(-1).price > 120);
  const breakEven = curve.markers.find((marker) => marker.label === "Break-even");
  assert.ok(breakEven);
  assert.ok(Math.abs(breakEven.pnl) < 1e-9);
  const target = curve.markers.find((marker) => marker.label === "Target");
  assert.ok(target);
  assert.ok(target.pnl > 0);
  const stop = curve.markers.find((marker) => marker.label === "Stop-loss");
  assert.ok(stop);
  assert.ok(stop.pnl < 0);
});

test("trade calculator supports independent optional leverage scenarios without changing base P&L", () => {
  const base = calculateTrade(tradeInput({ leverage: "" }));
  const leveraged = calculateTrade(tradeInput({ leverage: 3 }));
  assert.equal(base.valid, true);
  assert.equal(leveraged.valid, true);
  assert.equal(base.outputs.unrealizedPnl, leveraged.outputs.unrealizedPnl);
  assert.equal(leveraged.outputs.leverageScenario.multiplier, 3);
  assert.equal(leveraged.outputs.leverageScenario.notional, 3000);
  assert.equal(leveraged.outputs.leverageScenario.maximumLoss, base.outputs.maximumLossAtStop * 3);
  assert.ok(leveraged.warnings.some((item) => item.code === "leverage-scenario"));
});

test("trade calculator flags missing stop and risk budget, and does not require a risk budget for P&L", () => {
  const result = calculateTrade(tradeInput({ stopLoss: "", takeProfit: "", riskPct: "", equity: "" }));
  assert.equal(result.valid, true);
  assert.equal(result.outputs.unrealizedPnl, 90);
  assert.equal(result.outputs.estimatedRealizedPnl, 79);
  assert.equal(result.outputs.maximumLossAtStop, null);
  assert.ok(result.warnings.some((item) => item.code === "missing-stop"));
  assert.ok(result.warnings.some((item) => item.code === "missing-risk-budget"));
});

test("trade calculator rejects invalid lots, non-finite inputs, and inconsistent stop/target values", () => {
  assert.equal(calculateTrade(tradeInput({ lots: [{ quantity: -1, entryPrice: 100 }] })).valid, false);
  assert.equal(calculateTrade(tradeInput({ currentPrice: "Infinity" })).valid, false);
  assert.equal(calculateTrade(tradeInput({ stopLoss: 100 })).valid, false);
  assert.equal(calculateTrade(tradeInput({ takeProfit: 100 })).valid, false);
  assert.equal(calculateTrade(tradeInput({ buyFeePct: 100 })).valid, false);
  assert.equal(calculateTrade(tradeInput({ buyFeePct: 60, buySlippagePct: 40 })).valid, false);
  assert.equal(calculateTrade(tradeInput({ sellFeePct: 60, sellSlippagePct: 40 })).valid, false);
});

test("trade warnings detect risk-budget overruns, poor reward ratio, and concentration", () => {
  const result = calculateTrade(tradeInput({
    lots: [{ quantity: 10, entryPrice: 100 }], stopLoss: 80, takeProfit: 105,
    equity: 1000, riskPct: 1, concentrationLimitPct: 20, minimumRiskReward: 2
  }));
  assert.equal(result.valid, true);
  assert.ok(result.warnings.some((item) => item.code === "risk-budget-exceeded"));
  assert.ok(result.warnings.some((item) => item.code === "risk-reward-low"));
  assert.ok(result.warnings.some((item) => item.code === "concentration-high"));
});

test("constant-product pool starts at zero impermanent loss and estimates fees from share", () => {
  const result = calculateLiquidityPool(poolInput());
  assert.equal(result.valid, true);
  assert.equal(result.outputs.poolSharePct, 10);
  assert.equal(result.outputs.tokenAAmount, 50);
  assert.equal(result.outputs.tokenBAmount, 250);
  assert.equal(result.outputs.dailyFees, 30);
  assert.equal(result.outputs.monthlyFees, 900);
  assert.equal(result.outputs.annualFees, 10950);
  assert.equal(result.outputs.impermanentLossUsd, 0);
  assert.equal(result.outputs.lpValueAfterMove, 1000);
  assert.equal(result.outputs.netReturn, 885);
  assert.ok(Number.isFinite(result.outputs.feeApyPct));
});

test("constant-product pool calculates impermanent loss and holdings value for relative price moves", () => {
  const result = calculateLiquidityPool(poolInput({ movementAPct: 100, movementBPct: 0 }));
  assert.equal(result.valid, true);
  assert.ok(Math.abs(result.outputs.lpValueAfterMove - 1000 * Math.sqrt(2)) < 1e-10);
  assert.ok(Math.abs(result.outputs.holdValueAfterMove - 1500) < 1e-10);
  assert.ok(result.outputs.impermanentLossUsd < 0);
  assert.ok(Math.abs(result.outputs.impermanentLossPct - ((2 * Math.sqrt(2) / 3 - 1) * 100)) < 1e-10);
});

test("constant-product pool preserves zero impermanent loss when both tokens move equally", () => {
  const result = calculateLiquidityPool(poolInput({ movementAPct: 50, movementBPct: 50 }));
  assert.equal(result.valid, true);
  assert.ok(Math.abs(result.outputs.impermanentLossUsd) < 1e-10);
});

test("concentrated pool reports range boundaries, in-range and out-of-range outcomes", () => {
  const base = calculateLiquidityPool(poolInput({ model: "concentrated", rangePct: 20 }));
  const moved = calculateLiquidityPool(poolInput({ model: "concentrated", rangePct: 20, movementAPct: 50 }));
  assert.equal(base.valid, true);
  assert.equal(base.outputs.inRange, true);
  assert.equal(base.outputs.lowerRangePrice, 4);
  assert.equal(base.outputs.upperRangePrice, 6);
  assert.equal(moved.valid, true);
  assert.equal(moved.outputs.inRange, false);
  assert.ok(moved.warnings.some((item) => item.code === "out-of-range"));
  assert.ok(Number.isFinite(base.outputs.lpValueAfterMove));
});

test("pool calculator validates zero, negative, and extreme movement inputs safely", () => {
  assert.equal(calculateLiquidityPool(poolInput({ priceA: 0 })).valid, false);
  assert.equal(calculateLiquidityPool(poolInput({ movementAPct: -100 })).valid, false);
  const extreme = calculateLiquidityPool(poolInput({ dailyVolume: 1e308 }));
  assert.equal(extreme.valid, false);
  assert.ok(extreme.errors.length > 0);
  const subnormalPrice = calculateLiquidityPool(poolInput({ priceB: Number.MIN_VALUE }));
  assert.equal(subnormalPrice.valid, false);
  assert.ok(subnormalPrice.errors.some((error) => error.includes("safe calculation range")));
});

test("carry calculator combines funding, basis, financing, fees, ROI, and collateral buffer", () => {
  const result = calculateCarry(carryInput());
  assert.equal(result.valid, true);
  assert.equal(result.outputs.fundingEvents, 90);
  assert.equal(result.outputs.fundingPnl, 90);
  assert.equal(result.outputs.basisPnl, 100);
  assert.ok(Math.abs(result.outputs.borrowingCost - (10000 * 0.05 * 30 / 365)) < 1e-10);
  assert.ok(Math.abs(result.outputs.entryAndExitCosts - 28) < 1e-10);
  assert.ok(Math.abs(result.outputs.netPnl - (90 + 100 - result.outputs.borrowingCost - 28)) < 1e-10);
  assert.equal(result.outputs.liquidationBufferPct, 19.5);
  assert.equal(result.outputs.estimatedLeverage, 5);
  assert.equal(result.outputs.sensitivity.length, 5);
});

test("carry calculator reverses funding and basis signs for the long-perpetual direction", () => {
  const short = calculateCarry(carryInput());
  const long = calculateCarry(carryInput({ direction: "long_perp" }));
  assert.equal(long.valid, true);
  assert.equal(long.outputs.fundingPnl, -short.outputs.fundingPnl);
  assert.equal(long.outputs.basisPnl, -short.outputs.basisPnl);
  assert.ok(long.outputs.netPnl < short.outputs.netPnl);
});

test("carry break-even occurs no earlier than the first funding event", () => {
  const result = calculateCarry(carryInput({
    holdingDays: 5, fundingRatePct: 0.1, borrowAprPct: 0,
    tradeFeePct: 0.01, slippagePct: 0, exitBasisPct: 1
  }));
  assert.equal(result.valid, true);
  assert.ok(Math.abs(result.outputs.breakEvenDays - (8 / 24)) < 1e-12);
});

test("carry calculator handles negative funding and durations shorter than an interval", () => {
  const short = calculateCarry(carryInput({ holdingDays: 0.1, fundingRatePct: -0.01, collateral: "", maintenanceMarginPct: "" }));
  assert.equal(short.valid, true);
  assert.equal(short.outputs.fundingEvents, 0);
  assert.equal(short.outputs.fundingPnl, 0);
  assert.equal(short.outputs.liquidationBufferPct, null);
  assert.ok(short.warnings.some((item) => item.code === "no-funding-event"));
});

test("carry calculator requires maintenance margin with collateral and rejects invalid intervals", () => {
  assert.equal(calculateCarry(carryInput({ intervalHours: 0 })).valid, false);
  assert.equal(calculateCarry(carryInput({ collateral: 2000, maintenanceMarginPct: "" })).valid, false);
  assert.equal(calculateCarry(carryInput({ collateral: "", maintenanceMarginPct: "" })).valid, true);
});
