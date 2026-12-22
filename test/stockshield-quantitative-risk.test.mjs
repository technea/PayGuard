import test from "node:test";
import assert from "node:assert/strict";
import { analyzeHistoricalStockRisk, analyzeHistoricalStockPortfolioRisk } from "../src/mcp/stockshield-quantitative-risk.mjs";

const HOUR = 60 * 60 * 1000;
const START = Date.parse("2026-11-01T00:00:00.000Z");

function candles(count = 520, { gapEvery = 0 } = {}) {
  const rows = [];
  let close = 100;
  for (let index = 0; index < count; index += 1) {
    const open = close;
    const movement = index % 11 === 0 ? -0.012 : index % 7 === 0 ? 0.004 : 0.001;
    close = open * (1 + movement);
    rows.push({
      timestamp: START + index * HOUR * (gapEvery ? (Math.floor(index / gapEvery) + 1) : 1),
      open,
      high: Math.max(open, close) * 1.002,
      low: Math.min(open, close) * 0.998,
      close,
      volume_usd: 1200
    });
  }
  return rows;
}

function history(overrides = {}) {
  const rows = candles();
  return {
    status: "AVAILABLE",
    source: "GeckoTerminal Base pool OHLCV",
    checked_at: "2026-12-01T00:00:00.000Z",
    symbol: "NVDAc",
    name: "NVIDIA Corporation",
    contract_address: "0x1111111111111111111111111111111111111111",
    reference: { nav_status: "FRESH", effective_nav_usd: 150 },
    pool: { address: "0x2222222222222222222222222222222222222222", liquidity_usd: 500000 },
    intervals: { "24h": rows.slice(-24), "7d": rows.slice(-168), "1m": rows },
    ...overrides
  };
}

test("historical risk computes volatility, drawdown, ATR and empirical one-hour 95% VaR/CVaR from real candles", () => {
  const result = analyzeHistoricalStockRisk(history());
  assert.equal(result.status, "AVAILABLE");
  assert.equal(result.symbol, "NVDAc");
  assert.equal(result.history_source, "GeckoTerminal Base pool OHLCV");
  assert.equal(result.period_metrics["1m"].candle_count, 520);
  assert.equal(result.period_metrics["1m"].contiguous_hourly_return_count, 519);
  assert.equal(result.period_metrics["1m"].volatility_status, "OBSERVED");
  assert.ok(result.period_metrics["1m"].realized_volatility_annualized_pct > 0);
  assert.ok(result.period_metrics["1m"].max_drawdown_pct < 0);
  assert.ok(result.period_metrics["1m"].atr_14_usd > 0);
  assert.equal(result.historical_loss_risk.confidence_95.status, "AVAILABLE");
  assert.equal(result.historical_loss_risk.confidence_95.tail_sample_count, 26);
  assert.ok(result.historical_loss_risk.confidence_95.var_loss_pct > 0);
  assert.ok(result.historical_loss_risk.confidence_95.cvar_loss_pct >= result.historical_loss_risk.confidence_95.var_loss_pct);
  assert.equal(result.historical_loss_risk.confidence_99.status, "INSUFFICIENT_DATA");
  assert.equal(result.historical_loss_risk.horizons["1h"].confidence_95.status, "AVAILABLE");
  assert.equal(result.historical_loss_risk.horizons["6h"].confidence_95.status, "AVAILABLE");
  assert.equal(result.historical_loss_risk.horizons["6h"].confidence_95.horizon, "6h");
  assert.equal(result.historical_loss_risk.horizons["6h"].confidence_95.sample_count, 514);
  assert.equal(result.historical_loss_risk.horizons["24h"].confidence_95.status, "AVAILABLE");
  assert.equal(result.historical_loss_risk.horizons["24h"].confidence_95.horizon, "24h");
  assert.equal(result.historical_loss_risk.horizons["24h"].confidence_95.sample_count, 496);
  assert.ok(result.historical_loss_risk.horizons["24h"].confidence_95.cvar_loss_pct >= result.historical_loss_risk.horizons["24h"].confidence_95.var_loss_pct);
  assert.equal(result.historical_loss_risk.horizons["24h"].confidence_99.status, "INSUFFICIENT_DATA");
  assert.equal(result.nav_reference_status, "FRESH");
  assert.ok(Number.isFinite(result.nav_premium_discount_pct));
  assert.match(result.methodology.gap_handling, /excluded/);
});

test("weekly 7d VaR/CVaR uses only contiguous hourly windows when the 30-day source has enough samples", () => {
  const rows = candles(720);
  const result = analyzeHistoricalStockRisk(history({
    intervals: { "24h": rows.slice(-24), "7d": rows.slice(-168), "1m": rows }
  }));
  const weekly = result.historical_loss_risk.horizons["7d"].confidence_95;
  assert.equal(weekly.status, "AVAILABLE");
  assert.equal(weekly.horizon, "7d");
  assert.equal(weekly.sample_count, 552);
  assert.equal(weekly.tail_sample_count, 28);
  assert.ok(weekly.cvar_loss_pct >= weekly.var_loss_pct);
  assert.equal(result.historical_loss_risk.horizons["7d"].confidence_99.status, "INSUFFICIENT_DATA");
});

test("short history withholds VaR/CVaR rather than extrapolating a thin sample", () => {
  const rows = candles(40);
  const result = analyzeHistoricalStockRisk(history({
    intervals: { "24h": rows.slice(-24), "7d": rows, "1m": rows }
  }));
  assert.equal(result.status, "AVAILABLE");
  assert.equal(result.historical_loss_risk.confidence_95.status, "INSUFFICIENT_DATA");
  assert.equal(result.historical_loss_risk.confidence_95.var_loss_pct, null);
  assert.equal(result.historical_loss_risk.confidence_95.cvar_loss_pct, null);
  assert.equal(result.historical_loss_risk.confidence_99.status, "INSUFFICIENT_DATA");
  assert.equal(result.historical_loss_risk.horizons["6h"].confidence_95.status, "INSUFFICIENT_DATA");
  assert.equal(result.historical_loss_risk.horizons["24h"].confidence_95.status, "INSUFFICIENT_DATA");
  assert.equal(result.historical_loss_risk.horizons["7d"].confidence_95.status, "INSUFFICIENT_DATA");
});

test("multi-hour gaps are excluded from hourly volatility and tail-risk samples", () => {
  const rows = candles(150).map((row, index) => ({ ...row, timestamp: START + index * 2 * HOUR }));
  const result = analyzeHistoricalStockRisk(history({
    intervals: { "24h": rows.slice(-24), "7d": rows, "1m": rows }
  }));
  assert.equal(result.status, "AVAILABLE");
  assert.equal(result.period_metrics["1m"].contiguous_hourly_return_count, 0);
  assert.equal(result.period_metrics["1m"].realized_volatility_annualized_pct, null);
  assert.equal(result.period_metrics["1m"].atr_14_usd, null);
  assert.equal(result.historical_loss_risk.confidence_95.status, "INSUFFICIENT_DATA");
  assert.equal(result.historical_loss_risk.horizons["6h"].confidence_95.status, "INSUFFICIENT_DATA");
  assert.equal(result.historical_loss_risk.horizons["24h"].confidence_95.status, "INSUFFICIENT_DATA");
  assert.equal(result.historical_loss_risk.horizons["7d"].confidence_95.status, "INSUFFICIENT_DATA");
});

test("no-real-data history stays explicit and never returns fabricated numeric risk", () => {
  const result = analyzeHistoricalStockRisk({
    status: "NO_REAL_DATA",
    symbol: "NVDAc",
    reason: "No Base/USDC pool was found."
  });
  assert.equal(result.status, "NO_REAL_DATA");
  assert.equal(result.period_metrics["1m"], undefined);
  assert.equal(result.historical_loss_risk.confidence_95, null);
  assert.equal(result.nav_premium_discount_pct, null);
});

test("invalid OHLCV rows are excluded from risk calculations", () => {
  const rows = candles(140);
  rows.push({ timestamp: START + 141 * HOUR, open: 10, high: 5, low: 9, close: 10, volume_usd: 1 });
  const result = analyzeHistoricalStockRisk(history({
    intervals: { "24h": rows.slice(-24), "7d": rows.slice(-168), "1m": rows }
  }));
  assert.equal(result.period_metrics["1m"].invalid_candle_count, 1);
  assert.equal(result.period_metrics["1m"].candle_count, 140);
});

test("portfolio risk aligns assets, computes covariance/correlation, HHI and risk contributions", () => {
  const nvdaHistory = history();
  const appleHistory = history({
    symbol: "AAPLc",
    name: "Apple Inc.",
    contract_address: "0x3333333333333333333333333333333333333333"
  });
  const result = analyzeHistoricalStockPortfolioRisk({
    equityUsd: 10000,
    positions: [
      { symbol: "NVDAc", marketValueUsd: 5000, history: nvdaHistory },
      { symbol: "AAPLc", marketValueUsd: 5000, history: appleHistory }
    ]
  });
  assert.equal(result.status, "AVAILABLE");
  assert.equal(result.invested_market_value_usd, 10000);
  assert.equal(result.uninvested_cash_usd, 0);
  assert.equal(result.concentration.hhi, 0.5);
  assert.equal(result.concentration.effective_number_of_positions, 2);
  assert.equal(result.data_quality.matched_hourly_return_count, 519);
  assert.equal(result.correlation_matrix.NVDAc.AAPLc, 1);
  assert.equal(result.portfolio_statistics.average_pairwise_correlation, 1);
  assert.ok(Math.abs(result.portfolio_statistics.diversification_ratio - 1) < 1e-10);
  assert.ok(result.portfolio_statistics.realized_volatility_annualized_pct > 0);
  assert.equal(result.portfolio_statistics.empirical_historical_loss_risk.confidence_95.status, "AVAILABLE");
  assert.equal(result.portfolio_statistics.empirical_historical_loss_risk.confidence_99.status, "INSUFFICIENT_DATA");
  const totalContribution = result.risk_contributions.reduce((sum, item) => sum + item.contribution_to_portfolio_variance_pct, 0);
  assert.ok(Math.abs(totalContribution - 100) < 1e-9);
});

test("portfolio risk withholds covariance when any holding lacks real OHLCV history", () => {
  const result = analyzeHistoricalStockPortfolioRisk({
    equityUsd: 10000,
    positions: [
      { symbol: "NVDAc", marketValueUsd: 6000, history: history() },
      { symbol: "AAPLc", marketValueUsd: 4000, history: { status: "NO_REAL_DATA", symbol: "AAPLc", reason: "No Base/USDC pool." } }
    ]
  });
  assert.equal(result.status, "INCOMPLETE_HISTORY");
  assert.equal(result.portfolio_statistics, null);
  assert.equal(result.correlation_matrix, null);
  assert.deepEqual(result.data_quality.unavailable_symbols, ["AAPLc"]);
  assert.equal(result.concentration.hhi, 0.52);
});

test("portfolio risk withholds covariance and VaR when aligned history is below the sample threshold", () => {
  const shortRows = candles(100);
  const shortHistory = history({
    intervals: { "24h": shortRows.slice(-24), "7d": shortRows, "1m": shortRows }
  });
  const result = analyzeHistoricalStockPortfolioRisk({
    equityUsd: 10000,
    positions: [
      { symbol: "NVDAc", marketValueUsd: 5000, history: shortHistory },
      { symbol: "AAPLc", marketValueUsd: 5000, history: { ...shortHistory, symbol: "AAPLc" } }
    ]
  });
  assert.equal(result.status, "INSUFFICIENT_DATA");
  assert.equal(result.data_quality.matched_hourly_return_count, 99);
  assert.equal(result.portfolio_statistics, null);
  assert.equal(result.covariance_matrix_hourly_pct2, null);
});
